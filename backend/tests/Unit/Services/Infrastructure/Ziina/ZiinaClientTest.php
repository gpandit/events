<?php

namespace Tests\Unit\Services\Infrastructure\Ziina;

use HiEvents\DomainObjects\Status\ZiinaPaymentIntentStatus;
use HiEvents\Exceptions\Ziina\ZiinaApiException;
use HiEvents\Exceptions\Ziina\ZiinaConfigurationException;
use HiEvents\Services\Infrastructure\Ziina\DTO\CreateZiinaPaymentIntentDTO;
use HiEvents\Services\Infrastructure\Ziina\ZiinaClient;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class ZiinaClientTest extends TestCase
{
    private ZiinaClient $client;

    protected function setUp(): void
    {
        parent::setUp();

        config([
            'services.ziina.api_token' => 'test-token',
            'services.ziina.test_mode' => true,
            'services.ziina.base_url' => 'https://api-v2.ziina.com/api',
        ]);

        $this->client = new ZiinaClient;
    }

    public function testCreatesPaymentIntent(): void
    {
        Http::fake([
            'api-v2.ziina.com/api/payment_intent' => Http::response([
                'id' => 'pi_1',
                'status' => 'requires_payment_instrument',
                'amount' => 2500,
                'currency_code' => 'AED',
                'redirect_url' => 'https://pay.ziina.com/payment_intent/pi_1',
            ], 201),
        ]);

        $intent = $this->client->createPaymentIntent($this->createRequest());

        $this->assertSame('pi_1', $intent->id);
        $this->assertSame(ZiinaPaymentIntentStatus::REQUIRES_PAYMENT_INSTRUMENT, $intent->status);
        $this->assertSame('https://pay.ziina.com/payment_intent/pi_1', $intent->redirectUrl);

        Http::assertSent(function (Request $request) {
            return $request->method() === 'POST'
                && $request->url() === 'https://api-v2.ziina.com/api/payment_intent'
                && $request->hasHeader('Authorization', 'Bearer test-token')
                && $request['amount'] === 2500
                && $request['currency_code'] === 'AED'
                && $request['test'] === true
                && $request['success_url'] === 'https://example.test/success'
                && $request['cancel_url'] === 'https://example.test/cancel'
                && $request['failure_url'] === 'https://example.test/failure'
                && $request['expiry'] === '1893456000000';
        });
    }

    public function testGetsPaymentIntent(): void
    {
        Http::fake([
            'api-v2.ziina.com/api/payment_intent/pi_1' => Http::response([
                'id' => 'pi_1',
                'status' => 'completed',
                'amount' => 2500,
                'currency_code' => 'AED',
            ]),
        ]);

        $intent = $this->client->getPaymentIntent('pi_1');

        $this->assertSame(ZiinaPaymentIntentStatus::COMPLETED, $intent->status);

        Http::assertSent(fn (Request $request) => $request->method() === 'GET'
            && $request->url() === 'https://api-v2.ziina.com/api/payment_intent/pi_1');
    }

    public function testThrowsWhenZiinaRejectsTheRequest(): void
    {
        Http::fake([
            'api-v2.ziina.com/*' => Http::response(['message' => 'Unauthorized', 'statusCode' => 401], 401),
        ]);

        $this->expectException(ZiinaApiException::class);

        $this->client->getPaymentIntent('pi_1');
    }

    public function testThrowsWhenTokenIsNotConfigured(): void
    {
        config(['services.ziina.api_token' => null]);

        Http::fake();

        $this->expectException(ZiinaConfigurationException::class);

        try {
            $this->client->getPaymentIntent('pi_1');
        } finally {
            Http::assertNothingSent();
        }
    }

    private function createRequest(): CreateZiinaPaymentIntentDTO
    {
        return new CreateZiinaPaymentIntentDTO(
            amountMinorUnit: 2500,
            currencyCode: 'aed',
            message: '2 item(s) for event: Test (Order ABC)',
            successUrl: 'https://example.test/success',
            cancelUrl: 'https://example.test/cancel',
            failureUrl: 'https://example.test/failure',
            expiresAt: Carbon::createFromTimestampUTC(1893456000),
        );
    }
}
