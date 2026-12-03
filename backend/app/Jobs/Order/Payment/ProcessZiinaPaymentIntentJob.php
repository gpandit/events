<?php

namespace HiEvents\Jobs\Order\Payment;

use HiEvents\Services\Domain\Payment\Ziina\ZiinaPaymentSyncService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Throwable;

class ProcessZiinaPaymentIntentJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable;

    public int $tries = 3;

    /** @var array<int, int> */
    public array $backoff = [10, 60];

    public function __construct(
        public readonly string $paymentIntentId,
    ) {}

    /**
     * @throws Throwable
     */
    public function handle(ZiinaPaymentSyncService $syncService): void
    {
        $syncService->sync($this->paymentIntentId);
    }
}
