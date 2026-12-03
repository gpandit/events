<?php

namespace Tests\Unit\Services\Infrastructure\Ziina;

use HiEvents\Services\Infrastructure\Ziina\ZiinaWebhookSignatureVerifier;
use Tests\TestCase;

class ZiinaWebhookSignatureVerifierTest extends TestCase
{
    private const SECRET = 'ziina-webhook-secret';

    private const PAYLOAD = '{"event":"payment_intent.status.updated","data":{"id":"pi_1"}}';

    private ZiinaWebhookSignatureVerifier $verifier;

    protected function setUp(): void
    {
        parent::setUp();

        config(['services.ziina.webhook_secret' => self::SECRET]);

        $this->verifier = new ZiinaWebhookSignatureVerifier;
    }

    public function testAcceptsValidSignature(): void
    {
        $signature = hash_hmac('sha256', self::PAYLOAD, self::SECRET);

        $this->assertTrue($this->verifier->isValid(self::PAYLOAD, $signature));
    }

    public function testAcceptsUppercaseHexSignature(): void
    {
        $signature = strtoupper(hash_hmac('sha256', self::PAYLOAD, self::SECRET));

        $this->assertTrue($this->verifier->isValid(self::PAYLOAD, $signature));
    }

    public function testRejectsTamperedPayload(): void
    {
        $signature = hash_hmac('sha256', self::PAYLOAD, self::SECRET);

        $this->assertFalse($this->verifier->isValid(self::PAYLOAD.' ', $signature));
    }

    public function testRejectsSignatureMadeWithAnotherSecret(): void
    {
        $signature = hash_hmac('sha256', self::PAYLOAD, 'another-secret');

        $this->assertFalse($this->verifier->isValid(self::PAYLOAD, $signature));
    }

    public function testRejectsMissingSignature(): void
    {
        $this->assertFalse($this->verifier->isValid(self::PAYLOAD, null));
        $this->assertFalse($this->verifier->isValid(self::PAYLOAD, ''));
    }

    public function testRejectsEverythingWhenSecretIsNotConfigured(): void
    {
        config(['services.ziina.webhook_secret' => null]);

        $signature = hash_hmac('sha256', self::PAYLOAD, '');

        $this->assertFalse($this->verifier->isValid(self::PAYLOAD, $signature));
    }
}
