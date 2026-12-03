<?php

declare(strict_types=1);

namespace HiEvents\Services\Infrastructure\Ziina\DTO;

use HiEvents\DataTransferObjects\BaseDataObject;
use HiEvents\DomainObjects\Status\ZiinaPaymentIntentStatus;
use HiEvents\Exceptions\Ziina\ZiinaApiException;

class ZiinaPaymentIntentDTO extends BaseDataObject
{
    public function __construct(
        public string $id,
        public ZiinaPaymentIntentStatus $status,
        public int $amountMinorUnit,
        public string $currencyCode,
        public ?string $redirectUrl,
    ) {}

    /**
     * @throws ZiinaApiException
     */
    public static function fromApiResponse(array $response): self
    {
        $status = ZiinaPaymentIntentStatus::tryFrom((string) ($response['status'] ?? ''));

        if (! isset($response['id'], $response['amount'], $response['currency_code']) || $status === null) {
            throw new ZiinaApiException(__('Unexpected response from Ziina'));
        }

        return new self(
            id: (string) $response['id'],
            status: $status,
            amountMinorUnit: (int) $response['amount'],
            currencyCode: strtoupper((string) $response['currency_code']),
            redirectUrl: $response['redirect_url'] ?? null,
        );
    }
}
