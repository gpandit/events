<?php

namespace HiEvents\Services\Application\Handlers\Order\Payment\Ziina;

use HiEvents\DomainObjects\Enums\PaymentProviders;
use HiEvents\DomainObjects\EventDomainObject;
use HiEvents\DomainObjects\EventSettingDomainObject;
use HiEvents\DomainObjects\Generated\EventSettingDomainObjectAbstract;
use HiEvents\DomainObjects\Generated\ZiinaPaymentDomainObjectAbstract;
use HiEvents\DomainObjects\OrderDomainObject;
use HiEvents\DomainObjects\OrderItemDomainObject;
use HiEvents\DomainObjects\Status\OrderStatus;
use HiEvents\DomainObjects\Status\ZiinaPaymentIntentStatus;
use HiEvents\DomainObjects\ZiinaPaymentDomainObject;
use HiEvents\Exceptions\ResourceConflictException;
use HiEvents\Exceptions\UnauthorizedException;
use HiEvents\Exceptions\Ziina\ZiinaApiException;
use HiEvents\Exceptions\Ziina\ZiinaConfigurationException;
use HiEvents\Helper\Url;
use HiEvents\Repository\Eloquent\Value\Relationship;
use HiEvents\Repository\Interfaces\EventSettingsRepositoryInterface;
use HiEvents\Repository\Interfaces\OrderRepositoryInterface;
use HiEvents\Repository\Interfaces\ZiinaPaymentsRepositoryInterface;
use HiEvents\Services\Domain\Payment\Ziina\ZiinaPaymentSyncService;
use HiEvents\Services\Infrastructure\Session\CheckoutSessionManagementService;
use HiEvents\Services\Infrastructure\Ziina\DTO\CreateZiinaPaymentIntentDTO;
use HiEvents\Services\Infrastructure\Ziina\ZiinaClient;
use HiEvents\Values\MoneyValue;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Str;
use Throwable;

readonly class CreateZiinaPaymentIntentHandler
{
    private const MESSAGE_MAX_LENGTH = 200;

    public function __construct(
        private OrderRepositoryInterface $orderRepository,
        private ZiinaPaymentsRepositoryInterface $ziinaPaymentsRepository,
        private EventSettingsRepositoryInterface $eventSettingsRepository,
        private CheckoutSessionManagementService $sessionIdentifierService,
        private ZiinaClient $ziinaClient,
        private ZiinaPaymentSyncService $ziinaPaymentSyncService,
    ) {}

    /**
     * @return string The Ziina hosted payment page URL
     *
     * @throws ZiinaApiException
     * @throws ZiinaConfigurationException
     * @throws ResourceConflictException
     * @throws UnauthorizedException
     * @throws Throwable
     */
    public function handle(string $orderShortId): string
    {
        $order = $this->findVerifiedOrder($orderShortId);

        $this->assertZiinaEnabled($order);

        foreach ($this->findOpenPayments($order) as $openPayment) {
            $this->ziinaPaymentSyncService->sync($openPayment->getPaymentIntentId());
        }

        $order = $this->findVerifiedOrder($orderShortId);

        if ($order->getStatus() !== OrderStatus::RESERVED->name || $order->isReservedOrderExpired()) {
            throw new ResourceConflictException(__('Sorry, is expired or not in a valid state.'));
        }

        $openPayment = $this->findOpenPayments($order)->first();

        return $openPayment?->getRedirectUrl() ?? $this->createPaymentIntent($order);
    }

    /**
     * @throws UnauthorizedException
     */
    private function findVerifiedOrder(string $orderShortId): OrderDomainObject
    {
        $order = $this->orderRepository
            ->loadRelation(new Relationship(OrderItemDomainObject::class))
            ->loadRelation(new Relationship(EventDomainObject::class, name: 'event'))
            ->findByShortId($orderShortId);

        if (! $order || $order->getSessionId() === null || ! $this->sessionIdentifierService->verifySession($order->getSessionId())) {
            throw new UnauthorizedException(__('Sorry, we could not verify your session. Please create a new order.'));
        }

        return $order;
    }

    /**
     * @throws ResourceConflictException
     */
    private function assertZiinaEnabled(OrderDomainObject $order): void
    {
        /** @var EventSettingDomainObject $eventSettings */
        $eventSettings = $this->eventSettingsRepository->findFirstWhere([
            EventSettingDomainObjectAbstract::EVENT_ID => $order->getEventId(),
        ]);

        if (! collect($eventSettings->getPaymentProviders())->contains(PaymentProviders::ZIINA->value)) {
            throw new ResourceConflictException(__('Ziina payments are not enabled for this event.'));
        }
    }

    /**
     * @return Collection<int, ZiinaPaymentDomainObject>
     */
    private function findOpenPayments(OrderDomainObject $order): Collection
    {
        return $this->ziinaPaymentsRepository->findWhere([
            ZiinaPaymentDomainObjectAbstract::ORDER_ID => $order->getId(),
            [ZiinaPaymentDomainObjectAbstract::STATUS, 'in', ZiinaPaymentIntentStatus::openValues()],
        ]);
    }

    /**
     * @throws ZiinaApiException
     * @throws ZiinaConfigurationException
     */
    private function createPaymentIntent(OrderDomainObject $order): string
    {
        $amount = MoneyValue::fromFloat($order->getTotalGross(), $order->getCurrency());

        $intent = $this->ziinaClient->createPaymentIntent(new CreateZiinaPaymentIntentDTO(
            amountMinorUnit: $amount->toMinorUnit(),
            currencyCode: $order->getCurrency(),
            message: Str::limit($this->buildMessage($order), self::MESSAGE_MAX_LENGTH),
            successUrl: Url::getOrderFrontEndUrl(Url::ORDER_PAYMENT_RETURN, $order->getEventId(), $order->getShortId(), ['provider' => 'ziina']),
            cancelUrl: Url::getOrderFrontEndUrl(Url::ORDER_PAYMENT, $order->getEventId(), $order->getShortId()),
            failureUrl: Url::getOrderFrontEndUrl(Url::ORDER_PAYMENT, $order->getEventId(), $order->getShortId(), ['payment_failed' => 'true']),
            expiresAt: new Carbon($order->getReservedUntil()),
        ));

        if ($intent->redirectUrl === null) {
            throw new ZiinaApiException(__('Unexpected response from Ziina'));
        }

        $this->ziinaPaymentsRepository->create([
            ZiinaPaymentDomainObjectAbstract::ORDER_ID => $order->getId(),
            ZiinaPaymentDomainObjectAbstract::PAYMENT_INTENT_ID => $intent->id,
            ZiinaPaymentDomainObjectAbstract::STATUS => $intent->status->value,
            ZiinaPaymentDomainObjectAbstract::AMOUNT => $intent->amountMinorUnit,
            ZiinaPaymentDomainObjectAbstract::CURRENCY => $intent->currencyCode,
            ZiinaPaymentDomainObjectAbstract::REDIRECT_URL => $intent->redirectUrl,
        ]);

        return $intent->redirectUrl;
    }

    private function buildMessage(OrderDomainObject $order): string
    {
        return __(':item_count item(s) for event: :event_name (Order :order_short_id)', [
            'event_name' => Str::limit($order->getEvent()?->getTitle() ?? __('Event'), 75),
            'order_short_id' => $order->getShortId(),
            'item_count' => $order->getOrderItems()->sum(fn (OrderItemDomainObject $item) => $item->getQuantity()),
        ]);
    }
}
