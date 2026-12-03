<?php

namespace HiEvents\Repository\Eloquent;

use HiEvents\DomainObjects\ZiinaPaymentDomainObject;
use HiEvents\Models\ZiinaPayment;
use HiEvents\Repository\Interfaces\ZiinaPaymentsRepositoryInterface;

/**
 * @extends BaseRepository<ZiinaPaymentDomainObject>
 */
class ZiinaPaymentsRepository extends BaseRepository implements ZiinaPaymentsRepositoryInterface
{
    protected function getModel(): string
    {
        return ZiinaPayment::class;
    }

    public function getDomainObject(): string
    {
        return ZiinaPaymentDomainObject::class;
    }
}
