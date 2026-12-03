<?php

namespace Tests\Unit\Services\Application\Handlers\Order\Payment\Ziina;

use HiEvents\Exceptions\Ziina\InvalidZiinaWebhookException;
use HiEvents\Jobs\Order\Payment\ProcessZiinaPaymentIntentJob;
use HiEvents\Services\Application\Handlers\Order\Payment\Ziina\IncomingZiinaWebhookHandler;
use HiEvents\Services\Infrastructure\Ziina\ZiinaWebhookSignatureVerifier;
use Illuminate\Support\Facades\Queue;
use Tests\TestCase;

class IncomingZiinaWebhookHandlerTest extends TestCase
{
    private const SECRET = 'ziina-webhook-secret';

    private IncomingZiinaWebhookHandler $handler;

    protected function setUp(): void
    {
        parent::setUp();

        config(['services.ziina.webhook_secret' => self::SECRET]);

        Queue::fake();

        $this->handler = new IncomingZiinaWebhookHandler(new ZiinaWebhookSignatureVerifier);
    }

    public function testQueuesPaymentIntentStatusUpdates(): void
    {
        $payload = json_encode([
            'event' => 'payment_intent.status.updated',
            'data' => ['id' => 'pi_1', 'status' => 'completed'],
        ]);

        $this->handler->handle($payload, $this->sign($payload));

        Queue::assertPushed(
            ProcessZiinaPaymentIntentJob::class,
            fn (ProcessZiinaPaymentIntentJob $job) => $job->paymentIntentId === 'pi_1',
        );
    }

    public function testRejectsInvalidSignature(): void
    {
        $payload = json_encode([
            'event' => 'payment_intent.status.updated',
            'data' => ['id' => 'pi_1'],
        ]);

        try {
            $this->handler->handle($payload, 'not-a-valid-signature');
            $this->fail('Expected the webhook to be rejected');
        } catch (InvalidZiinaWebhookException) {
            Queue::assertNothingPushed();
        }
    }

    public function testIgnoresOtherEvents(): void
    {
        $payload = json_encode([
            'event' => 'refund.status.updated',
            'data' => ['id' => 'refund_1'],
        ]);

        $this->handler->handle($payload, $this->sign($payload));

        Queue::assertNothingPushed();
    }

    public function testIgnoresPayloadWithoutPaymentIntentId(): void
    {
        $payload = json_encode(['event' => 'payment_intent.status.updated', 'data' => []]);

        $this->handler->handle($payload, $this->sign($payload));

        Queue::assertNothingPushed();
    }

    public function testIgnoresMalformedJson(): void
    {
        $payload = 'not json';

        $this->handler->handle($payload, $this->sign($payload));

        Queue::assertNothingPushed();
    }

    private function sign(string $payload): string
    {
        return hash_hmac('sha256', $payload, self::SECRET);
    }
}
