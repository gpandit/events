<?php

declare(strict_types=1);

namespace HiEvents\Services\Infrastructure\Ziina\DTO;

use HiEvents\DataTransferObjects\BaseDataObject;
use Illuminate\Support\Carbon;

class CreateZiinaPaymentIntentDTO extends BaseDataObject
{
    public function __construct(
        public int $amountMinorUnit,
        public string $currencyCode,
        public string $message,
        public string $successUrl,
        public string $cancelUrl,
        public string $failureUrl,
        public Carbon $expiresAt,
    ) {}
}
