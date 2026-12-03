<?php

namespace HiEvents\Services\Application\Handlers\Order\Payment\Ziina;

use HiEvents\DomainObjects\Generated\ZiinaPaymentDomainObjectAbstract;
use HiEvents\DomainObjects\Status\ZiinaPaymentIntentStatus;
use HiEvents\Exceptions\UnauthorizedException;
use HiEvents\Exceptions\Ziina\ZiinaApiException;
use HiEvents\Exceptions\Ziina\ZiinaConfigurationException;
use HiEvents\Repository\Interfaces\OrderRepositoryInterface;
use HiEvents\Repository\Interfaces\ZiinaPaymentsRepositoryInterface;
use HiEvents\Services\Domain\Payment\Ziina\ZiinaPaymentSyncService;
use HiEvents\Services\Infrastructure\Session\CheckoutSessionManagementService;
use Throwable;

readonly class SyncZiinaPaymentHandler
{
    public function __construct(
        private OrderRepositoryInterface $orderRepository,
        private ZiinaPaymentsRepositoryInterface $ziinaPaymentsRepository,
        private CheckoutSessionManagementService $sessionIdentifierService,
        private ZiinaPaymentSyncService $ziinaPaymentSyncService,
    ) {}

    /**
     * @throws UnauthorizedException
     * @throws ZiinaApiException
     * @throws ZiinaConfigurationException
     * @throws Throwable
     */
    public function handle(string $orderShortId): void
    {
        $order = $this->orderRepository->findByShortId($orderShortId);

        if (! $order || $order->getSessionId() === null || ! $this->sessionIdentifierService->verifySession($order->getSessionId())) {
            throw new UnauthorizedException(__('Sorry, we could not verify your session. Please create a new order.'));
        }

        $openPayments = $this->ziinaPaymentsRepository->findWhere([
            ZiinaPaymentDomainObjectAbstract::ORDER_ID => $order->getId(),
            [ZiinaPaymentDomainObjectAbstract::STATUS, 'in', ZiinaPaymentIntentStatus::openValues()],
        ]);

        foreach ($openPayments as $openPayment) {
            $this->ziinaPaymentSyncService->sync($openPayment->getPaymentIntentId());
        }
    }
}
