<?php

namespace Tests\Unit\Services\Infrastructure\Ziina;

use HiEvents\DomainObjects\Status\ZiinaPaymentIntentStatus;
use HiEvents\Exceptions\Ziina\ZiinaApiException;
use HiEvents\Services\Infrastructure\Ziina\DTO\ZiinaPaymentIntentDTO;
use Tests\TestCase;

class ZiinaPaymentIntentDTOTest extends TestCase
{
    public function testParsesApiResponse(): void
    {
        $dto = ZiinaPaymentIntentDTO::fromApiResponse([
            'id' => 'pi_123',
            'status' => 'requires_payment_instrument',
            'amount' => 1050,
            'currency_code' => 'aed',
            'redirect_url' => 'https://pay.ziina.com/payment_intent/pi_123',
        ]);

        $this->assertSame('pi_123', $dto->id);
        $this->assertSame(ZiinaPaymentIntentStatus::REQUIRES_PAYMENT_INSTRUMENT, $dto->status);
        $this->assertSame(1050, $dto->amountMinorUnit);
        $this->assertSame('AED', $dto->currencyCode);
        $this->assertSame('https://pay.ziina.com/payment_intent/pi_123', $dto->redirectUrl);
    }

    public function testRedirectUrlIsOptional(): void
    {
        $dto = ZiinaPaymentIntentDTO::fromApiResponse([
            'id' => 'pi_123',
            'status' => 'completed',
            'amount' => 500,
            'currency_code' => 'AED',
        ]);

        $this->assertNull($dto->redirectUrl);
        $this->assertSame(ZiinaPaymentIntentStatus::COMPLETED, $dto->status);
    }

    public function testRejectsUnknownStatus(): void
    {
        $this->expectException(ZiinaApiException::class);

        ZiinaPaymentIntentDTO::fromApiResponse([
            'id' => 'pi_123',
            'status' => 'something_new',
            'amount' => 500,
            'currency_code' => 'AED',
        ]);
    }

    public function testRejectsResponseWithoutId(): void
    {
        $this->expectException(ZiinaApiException::class);

        ZiinaPaymentIntentDTO::fromApiResponse([
            'status' => 'completed',
            'amount' => 500,
            'currency_code' => 'AED',
        ]);
    }

    public function testOpenStatusValuesExcludeFinalStatuses(): void
    {
        $this->assertSame(
            ['requires_payment_instrument', 'requires_user_action', 'pending'],
            ZiinaPaymentIntentStatus::openValues(),
        );
    }
}
