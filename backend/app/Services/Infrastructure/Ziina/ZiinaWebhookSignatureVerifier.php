<?php

namespace HiEvents\Services\Infrastructure\Ziina;

class ZiinaWebhookSignatureVerifier
{
    public function isValid(string $payload, ?string $signature): bool
    {
        $secret = config('services.ziina.webhook_secret');

        if (empty($secret) || empty($signature)) {
            return false;
        }

        return hash_equals(hash_hmac('sha256', $payload, $secret), strtolower($signature));
    }
}
