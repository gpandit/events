<?php

namespace HiEvents\Services\Domain\Payment\Ziina;

use HiEvents\DomainObjects\Enums\PaymentProviders;
use HiEvents\DomainObjects\EventSettingDomainObject;
use HiEvents\DomainObjects\Generated\EventSettingDomainObjectAbstract;
use HiEvents\DomainObjects\Generated\OrderDomainObjectAbstract;
use HiEvents\DomainObjects\Generated\ZiinaPaymentDomainObjectAbstract;
use HiEvents\DomainObjects\OrderDomainObject;
use HiEvents\DomainObjects\OrderItemDomainObject;
use HiEvents\DomainObjects\Status\AttendeeStatus;
use HiEvents\DomainObjects\Status\OrderPaymentStatus;
use HiEvents\DomainObjects\Status\OrderStatus;
use HiEvents\DomainObjects\Status\ZiinaPaymentIntentStatus;
use HiEvents\DomainObjects\ZiinaPaymentDomainObject;
use HiEvents\Enterprise\Seating\Services\Domain\SeatedOrderCompletionGuard;
use HiEvents\Events\OrderStatusChangedEvent;
use HiEvents\Exceptions\CannotAcceptPaymentException;
use HiEvents\Exceptions\ResourceConflictException;
use HiEvents\Repository\Eloquent\Value\Relationship;
use HiEvents\Repository\Interfaces\AffiliateRepositoryInterface;
use HiEvents\Repository\Interfaces\AttendeeRepositoryInterface;
use HiEvents\Repository\Interfaces\EventSettingsRepositoryInterface;
use HiEvents\Repository\Interfaces\OrderRepositoryInterface;
use HiEvents\Repository\Interfaces\ZiinaPaymentsRepositoryInterface;
use HiEvents\Services\Domain\Order\OccurrenceStatusValidator;
use HiEvents\Services\Domain\Product\ProductQuantityUpdateService;
use HiEvents\Services\Infrastructure\DomainEvents\DomainEventDispatcherService;
use HiEvents\Services\Infrastructure\DomainEvents\Enums\DomainEventType;
use HiEvents\Services\Infrastructure\DomainEvents\Events\OrderEvent;
use HiEvents\Services\Infrastructure\Lock\TransactionLockService;
use HiEvents\Services\Infrastructure\Ziina\DTO\ZiinaPaymentIntentDTO;
use HiEvents\Values\MoneyValue;
use Illuminate\Database\DatabaseManager;
use Psr\Log\LoggerInterface;
use Throwable;

class ZiinaOrderCompletionService
{
    public function __construct(
        private readonly OrderRepositoryInterface $orderRepository,
        private readonly ZiinaPaymentsRepositoryInterface $ziinaPaymentsRepository,
        private readonly AffiliateRepositoryInterface $affiliateRepository,
        private readonly AttendeeRepositoryInterface $attendeeRepository,
        private readonly EventSettingsRepositoryInterface $eventSettingsRepository,
        private readonly ProductQuantityUpdateService $quantityUpdateService,
        private readonly OccurrenceStatusValidator $occurrenceStatusValidator,
        private readonly SeatedOrderCompletionGuard $seatedOrderCompletionGuard,
        private readonly TransactionLockService $transactionLockService,
        private readonly DomainEventDispatcherService $domainEventDispatcherService,
        private readonly DatabaseManager $databaseManager,
        private readonly LoggerInterface $logger,
    ) {}

    /**
     * @throws CannotAcceptPaymentException
     * @throws Throwable
     */
    public function complete(string $paymentIntentId, ZiinaPaymentIntentDTO $intent): void
    {
        $completedOrder = $this->databaseManager->transaction(
            fn () => $this->completeUnderLock($paymentIntentId, $intent)
        );

        if ($completedOrder === null) {
            return;
        }

        /** @var EventSettingDomainObject $eventSettings */
        $eventSettings = $this->eventSettingsRepository->findFirstWhere([
            EventSettingDomainObjectAbstract::EVENT_ID => $completedOrder->getEventId(),
        ]);

        $orderHasEmail = $completedOrder->getEmail() !== null;

        event(new OrderStatusChangedEvent(
            $completedOrder,
            sendEmails: $orderHasEmail,
            createInvoice: $eventSettings->getEnableInvoicing() && $orderHasEmail,
        ));

        $this->domainEventDispatcherService->dispatch(
            new OrderEvent(
                type: DomainEventType::ORDER_CREATED,
                orderId: $completedOrder->getId(),
            ),
        );
    }

    public function markPaymentCompleted(ZiinaPaymentDomainObject $payment): void
    {
        $this->ziinaPaymentsRepository->updateFromArray($payment->getId(), [
            ZiinaPaymentDomainObjectAbstract::STATUS => ZiinaPaymentIntentStatus::COMPLETED->value,
        ]);
    }

    /**
     * @throws CannotAcceptPaymentException
     */
    private function completeUnderLock(string $paymentIntentId, ZiinaPaymentIntentDTO $intent): ?OrderDomainObject
    {
        $payment = $this->findPayment($paymentIntentId);

        if ($payment?->getOrder() === null) {
            throw new CannotAcceptPaymentException(
                __('Payment was successful, but the order is no longer valid. Payment: :id', ['id' => $paymentIntentId])
            );
        }

        $this->transactionLockService->lockOrder($payment->getOrder()->getShortId());

        $payment = $this->findPayment($paymentIntentId);
        $order = $payment->getOrder();

        if ($payment->getStatus() === ZiinaPaymentIntentStatus::COMPLETED->value) {
            return null;
        }

        if ($order->getPaymentStatus() === OrderPaymentStatus::PAYMENT_RECEIVED->name) {
            $this->markPaymentCompleted($payment);

            $this->logger->error('Ziina payment received for an order that was already paid and needs a manual refund', [
                'payment_intent' => $paymentIntentId,
                'order_id' => $order->getId(),
            ]);

            return null;
        }

        $this->assertOrderCanAcceptPayment($order, $intent);

        $this->markPaymentCompleted($payment);

        $updatedOrder = $this->updateOrderStatuses($order);

        $this->attendeeRepository->updateWhere(
            attributes: ['status' => AttendeeStatus::ACTIVE->name],
            where: [
                'order_id' => $updatedOrder->getId(),
                'status' => AttendeeStatus::AWAITING_PAYMENT->name,
            ],
        );

        $this->quantityUpdateService->updateQuantitiesFromOrder($updatedOrder);

        $this->logger->info('Ziina payment completed', [
            'payment_intent' => $paymentIntentId,
            'order_id' => $updatedOrder->getId(),
            'amount' => $intent->amountMinorUnit,
            'currency' => $intent->currencyCode,
        ]);

        return $updatedOrder;
    }

    private function findPayment(string $paymentIntentId): ?ZiinaPaymentDomainObject
    {
        /** @var ZiinaPaymentDomainObject|null */
        return $this->ziinaPaymentsRepository
            ->loadRelation(new Relationship(OrderDomainObject::class, name: 'order', nested: [
                new Relationship(OrderItemDomainObject::class),
            ]))
            ->findFirstWhere([
                ZiinaPaymentDomainObjectAbstract::PAYMENT_INTENT_ID => $paymentIntentId,
            ]);
    }

    /**
     * @throws CannotAcceptPaymentException
     */
    private function assertOrderCanAcceptPayment(OrderDomainObject $order, ZiinaPaymentIntentDTO $intent): void
    {
        $expectedAmount = MoneyValue::fromFloat($order->getTotalGross(), $order->getCurrency())->toMinorUnit();

        if ($intent->amountMinorUnit !== $expectedAmount
            || $intent->currencyCode !== strtoupper($order->getCurrency())) {
            throw new CannotAcceptPaymentException(
                __('Payment amount does not match the order total. Order: :id', ['id' => $order->getId()])
            );
        }

        if (! in_array($order->getPaymentStatus(), [
            OrderPaymentStatus::AWAITING_PAYMENT->name,
            OrderPaymentStatus::PAYMENT_FAILED->name,
        ], true)) {
            throw new CannotAcceptPaymentException(
                __('Order is not awaiting payment. Order: :id', ['id' => $order->getId()])
            );
        }

        if (in_array($order->getStatus(), [OrderStatus::CANCELLED->name, OrderStatus::ABANDONED->name], true)) {
            throw new CannotAcceptPaymentException(
                __('Payment was successful, but the order is no longer valid. Order: :id', ['id' => $order->getId()])
            );
        }

        if ($this->occurrenceStatusValidator->findBlockingOccurrence($order) !== null) {
            throw new CannotAcceptPaymentException(
                __('Payment was successful, but the event date is no longer available. Order: :id', ['id' => $order->getId()])
            );
        }

        if ($order->isReservedOrderExpired()) {
            throw new CannotAcceptPaymentException(
                __('Payment was successful, but order has expired. Order: :id', ['id' => $order->getId()])
            );
        }

        try {
            $this->seatedOrderCompletionGuard->assertSeatsHeld($order);
        } catch (ResourceConflictException) {
            throw new CannotAcceptPaymentException(
                __('Payment was successful, but the seats are no longer held. Order: :id', ['id' => $order->getId()])
            );
        }
    }

    private function updateOrderStatuses(OrderDomainObject $order): OrderDomainObject
    {
        $updatedOrder = $this->orderRepository
            ->loadRelation(OrderItemDomainObject::class)
            ->updateFromArray($order->getId(), [
                OrderDomainObjectAbstract::PAYMENT_STATUS => OrderPaymentStatus::PAYMENT_RECEIVED->name,
                OrderDomainObjectAbstract::STATUS => OrderStatus::COMPLETED->name,
                OrderDomainObjectAbstract::PAYMENT_PROVIDER => PaymentProviders::ZIINA->value,
            ]);

        if ($updatedOrder->getAffiliateId()) {
            $this->affiliateRepository->incrementSales(
                affiliateId: $updatedOrder->getAffiliateId(),
                amount: $updatedOrder->getTotalGross(),
            );
        }

        return $updatedOrder;
    }
}
