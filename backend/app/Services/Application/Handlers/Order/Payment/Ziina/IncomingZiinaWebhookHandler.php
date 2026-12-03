<?php

namespace HiEvents\Services\Application\Handlers\Order\Payment\Ziina;

use HiEvents\Exceptions\Ziina\InvalidZiinaWebhookException;
use HiEvents\Jobs\Order\Payment\ProcessZiinaPaymentIntentJob;
use HiEvents\Services\Infrastructure\Ziina\ZiinaWebhookSignatureVerifier;

readonly class IncomingZiinaWebhookHandler
{
    private const PAYMENT_INTENT_STATUS_UPDATED_EVENT = 'payment_intent.status.updated';

    public function __construct(
        private ZiinaWebhookSignatureVerifier $signatureVerifier,
    ) {}

    /**
     * @throws InvalidZiinaWebhookException
     */
    public function handle(string $payload, ?string $signature): void
    {
        if (! $this->signatureVerifier->isValid($payload, $signature)) {
            throw new InvalidZiinaWebhookException(__('Invalid Ziina webhook signature'));
        }

        $body = json_decode($payload, true);

        if (! is_array($body) || ($body['event'] ?? null) !== self::PAYMENT_INTENT_STATUS_UPDATED_EVENT) {
            return;
        }

        $paymentIntentId = $body['data']['id'] ?? null;

        if (! is_string($paymentIntentId) || $paymentIntentId === '') {
            return;
        }

        ProcessZiinaPaymentIntentJob::dispatch($paymentIntentId);
    }
}
