<?php

declare(strict_types=1);

namespace HiEvents\DomainObjects\Status;

use HiEvents\DomainObjects\Enums\BaseEnum;

enum ZiinaPaymentIntentStatus: string
{
    use BaseEnum;

    case REQUIRES_PAYMENT_INSTRUMENT = 'requires_payment_instrument';
    case REQUIRES_USER_ACTION = 'requires_user_action';
    case PENDING = 'pending';
    case COMPLETED = 'completed';
    case FAILED = 'failed';
    case CANCELED = 'canceled';

    /**
     * @return array<int, string>
     */
    public static function openValues(): array
    {
        return [
            self::REQUIRES_PAYMENT_INSTRUMENT->value,
            self::REQUIRES_USER_ACTION->value,
            self::PENDING->value,
        ];
    }
}
