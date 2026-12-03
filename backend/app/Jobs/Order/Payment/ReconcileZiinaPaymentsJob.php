<?php

namespace HiEvents\Jobs\Order\Payment;

use HiEvents\DomainObjects\Generated\ZiinaPaymentDomainObjectAbstract;
use HiEvents\DomainObjects\Status\ZiinaPaymentIntentStatus;
use HiEvents\Repository\Interfaces\ZiinaPaymentsRepositoryInterface;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;

class ReconcileZiinaPaymentsJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable;

    private const LOOKBACK_HOURS = 1;

    public function handle(ZiinaPaymentsRepositoryInterface $ziinaPaymentsRepository): void
    {
        $openPayments = $ziinaPaymentsRepository->findWhere([
            [ZiinaPaymentDomainObjectAbstract::STATUS, 'in', ZiinaPaymentIntentStatus::openValues()],
            [ZiinaPaymentDomainObjectAbstract::CREATED_AT, '>=', now()->subHours(self::LOOKBACK_HOURS)],
        ]);

        foreach ($openPayments as $openPayment) {
            ProcessZiinaPaymentIntentJob::dispatch($openPayment->getPaymentIntentId());
        }
    }
}
