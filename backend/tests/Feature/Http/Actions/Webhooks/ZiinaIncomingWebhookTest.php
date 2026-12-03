<?php

namespace Tests\Feature\Http\Actions\Webhooks;

use HiEvents\Jobs\Order\Payment\ProcessZiinaPaymentIntentJob;
use Illuminate\Support\Facades\Queue;
use Tests\TestCase;

class ZiinaIncomingWebhookTest extends TestCase
{
    private const WEBHOOK_SECRET = 'ziina_feature_test_secret';

    protected function setUp(): void
    {
        parent::setUp();

        config(['services.ziina.webhook_secret' => self::WEBHOOK_SECRET]);

        Queue::fake();
    }

    public function test_signed_payment_intent_update_is_queued(): void
    {
        $payload = json_encode([
            'event' => 'payment_intent.status.updated',
            'data' => ['id' => 'pi_feature_test', 'status' => 'completed'],
        ], JSON_THROW_ON_ERROR);

        $this->postWebhook($payload, hash_hmac('sha256', $payload, self::WEBHOOK_SECRET))
            ->assertNoContent();

        Queue::assertPushed(
            ProcessZiinaPaymentIntentJob::class,
            fn (ProcessZiinaPaymentIntentJob $job) => $job->paymentIntentId === 'pi_feature_test',
        );
    }

    public function test_unsigned_webhook_is_rejected(): void
    {
        $payload = json_encode([
            'event' => 'payment_intent.status.updated',
            'data' => ['id' => 'pi_feature_test', 'status' => 'completed'],
        ], JSON_THROW_ON_ERROR);

        $this->postWebhook($payload, null)->assertStatus(400);

        Queue::assertNothingPushed();
    }

    public function test_webhook_signed_with_the_wrong_secret_is_rejected(): void
    {
        $payload = json_encode([
            'event' => 'payment_intent.status.updated',
            'data' => ['id' => 'pi_feature_test', 'status' => 'completed'],
        ], JSON_THROW_ON_ERROR);

        $this->postWebhook($payload, hash_hmac('sha256', $payload, 'wrong-secret'))->assertStatus(400);

        Queue::assertNothingPushed();
    }

    private function postWebhook(string $payload, ?string $signature)
    {
        $server = ['CONTENT_TYPE' => 'application/json'];

        if ($signature !== null) {
            $server['HTTP_X_HMAC_SIGNATURE'] = $signature;
        }

        return $this->call(
            method: 'POST',
            uri: '/public/webhooks/ziina',
            server: $server,
            content: $payload,
        );
    }
}
