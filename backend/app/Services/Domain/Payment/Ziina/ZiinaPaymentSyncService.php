<?php

namespace HiEvents\Services\Domain\Payment\Ziina;

use HiEvents\DomainObjects\Generated\ZiinaPaymentDomainObjectAbstract;
use HiEvents\DomainObjects\Status\ZiinaPaymentIntentStatus;
use HiEvents\DomainObjects\ZiinaPaymentDomainObject;
use HiEvents\Exceptions\CannotAcceptPaymentException;
use HiEvents\Exceptions\Ziina\ZiinaApiException;
use HiEvents\Exceptions\Ziina\ZiinaConfigurationException;
use HiEvents\Repository\Interfaces\ZiinaPaymentsRepositoryInterface;
use HiEvents\Services\Infrastructure\Ziina\DTO\ZiinaPaymentIntentDTO;
use HiEvents\Services\Infrastructure\Ziina\ZiinaClient;
use Psr\Log\LoggerInterface;
use Throwable;

class ZiinaPaymentSyncService
{
    public function __construct(
        private readonly ZiinaClient $ziinaClient,
        private readonly ZiinaPaymentsRepositoryInterface $ziinaPaymentsRepository,
        private readonly ZiinaOrderCompletionService $orderCompletionService,
        private readonly LoggerInterface $logger,
    ) {}

    /**
     * @throws ZiinaApiException
     * @throws ZiinaConfigurationException
     * @throws Throwable
     */
    public function sync(string $paymentIntentId): void
    {
        /** @var ZiinaPaymentDomainObject|null $payment */
        $payment = $this->ziinaPaymentsRepository->findFirstWhere([
            ZiinaPaymentDomainObjectAbstract::PAYMENT_INTENT_ID => $paymentIntentId,
        ]);

        if ($payment === null) {
            $this->logger->info('Ignoring Ziina payment intent that does not belong to an order', [
                'payment_intent' => $paymentIntentId,
            ]);

            return;
        }

        $intent = $this->ziinaClient->getPaymentIntent($paymentIntentId);

        if ($intent->status === ZiinaPaymentIntentStatus::COMPLETED) {
            $this->completeOrder($payment, $paymentIntentId, $intent);

            return;
        }

        if ($intent->status->value !== $payment->getStatus()) {
            $this->ziinaPaymentsRepository->updateFromArray($payment->getId(), [
                ZiinaPaymentDomainObjectAbstract::STATUS => $intent->status->value,
            ]);
        }
    }

    /**
     * @throws Throwable
     */
    private function completeOrder(
        ZiinaPaymentDomainObject $payment,
        string $paymentIntentId,
        ZiinaPaymentIntentDTO $intent,
    ): void {
        try {
            $this->orderCompletionService->complete($paymentIntentId, $intent);
        } catch (CannotAcceptPaymentException $exception) {
            $this->orderCompletionService->markPaymentCompleted($payment);

            $this->logger->error('Ziina payment could not be applied to its order and needs a manual refund', [
                'payment_intent' => $paymentIntentId,
                'order_id' => $payment->getOrderId(),
                'reason' => $exception->getMessage(),
            ]);
        }
    }
}
