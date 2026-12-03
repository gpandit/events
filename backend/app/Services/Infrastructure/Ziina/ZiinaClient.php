<?php

namespace HiEvents\Services\Infrastructure\Ziina;

use HiEvents\Exceptions\Ziina\ZiinaApiException;
use HiEvents\Exceptions\Ziina\ZiinaConfigurationException;
use HiEvents\Services\Infrastructure\Ziina\DTO\CreateZiinaPaymentIntentDTO;
use HiEvents\Services\Infrastructure\Ziina\DTO\ZiinaPaymentIntentDTO;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;

class ZiinaClient
{
    private const TIMEOUT_SECONDS = 15;

    /**
     * @throws ZiinaApiException
     * @throws ZiinaConfigurationException
     */
    public function createPaymentIntent(CreateZiinaPaymentIntentDTO $request): ZiinaPaymentIntentDTO
    {
        $response = $this->send(fn (PendingRequest $client) => $client->post('payment_intent', [
            'amount' => $request->amountMinorUnit,
            'currency_code' => strtoupper($request->currencyCode),
            'message' => $request->message,
            'success_url' => $request->successUrl,
            'cancel_url' => $request->cancelUrl,
            'failure_url' => $request->failureUrl,
            'expiry' => (string) ($request->expiresAt->getTimestamp() * 1000),
            'test' => (bool) config('services.ziina.test_mode'),
        ]));

        return ZiinaPaymentIntentDTO::fromApiResponse($response->json() ?? []);
    }

    /**
     * @throws ZiinaApiException
     * @throws ZiinaConfigurationException
     */
    public function getPaymentIntent(string $paymentIntentId): ZiinaPaymentIntentDTO
    {
        $response = $this->send(fn (PendingRequest $client) => $client->get('payment_intent/'.rawurlencode($paymentIntentId)));

        return ZiinaPaymentIntentDTO::fromApiResponse($response->json() ?? []);
    }

    /**
     * @throws ZiinaApiException
     * @throws ZiinaConfigurationException
     */
    private function send(callable $call): Response
    {
        try {
            $response = $call($this->client());
        } catch (ConnectionException $exception) {
            throw new ZiinaApiException(__('Could not reach Ziina'), previous: $exception);
        }

        if ($response->failed()) {
            throw new ZiinaApiException(
                __('Ziina request failed with status :status: :body', [
                    'status' => $response->status(),
                    'body' => $response->body(),
                ])
            );
        }

        return $response;
    }

    /**
     * @throws ZiinaConfigurationException
     */
    private function client(): PendingRequest
    {
        $token = config('services.ziina.api_token');

        if (empty($token)) {
            throw new ZiinaConfigurationException(__('Ziina is not configured'));
        }

        return Http::baseUrl(rtrim((string) config('services.ziina.base_url'), '/').'/')
            ->withToken($token)
            ->acceptJson()
            ->asJson()
            ->timeout(self::TIMEOUT_SECONDS);
    }
}
