<?php

namespace Tests\Unit\Services\Domain\Payment\Ziina;

use HiEvents\DomainObjects\Generated\ZiinaPaymentDomainObjectAbstract;
use HiEvents\DomainObjects\Status\ZiinaPaymentIntentStatus;
use HiEvents\DomainObjects\ZiinaPaymentDomainObject;
use HiEvents\Exceptions\CannotAcceptPaymentException;
use HiEvents\Repository\Interfaces\ZiinaPaymentsRepositoryInterface;
use HiEvents\Services\Domain\Payment\Ziina\ZiinaOrderCompletionService;
use HiEvents\Services\Domain\Payment\Ziina\ZiinaPaymentSyncService;
use HiEvents\Services\Infrastructure\Ziina\DTO\ZiinaPaymentIntentDTO;
use HiEvents\Services\Infrastructure\Ziina\ZiinaClient;
use Mockery;
use Mockery\MockInterface;
use Psr\Log\LoggerInterface;
use Tests\TestCase;

class ZiinaPaymentSyncServiceTest extends TestCase
{
    private ZiinaClient|MockInterface $client;

    private ZiinaPaymentsRepositoryInterface|MockInterface $repository;

    private ZiinaOrderCompletionService|MockInterface $completionService;

    private LoggerInterface|MockInterface $logger;

    private ZiinaPaymentSyncService $service;

    protected function setUp(): void
    {
        parent::setUp();

        $this->client = Mockery::mock(ZiinaClient::class);
        $this->repository = Mockery::mock(ZiinaPaymentsRepositoryInterface::class);
        $this->completionService = Mockery::mock(ZiinaOrderCompletionService::class);
        $this->logger = Mockery::mock(LoggerInterface::class)->shouldIgnoreMissing();

        $this->service = new ZiinaPaymentSyncService(
            $this->client,
            $this->repository,
            $this->completionService,
            $this->logger,
        );
    }

    public function testIgnoresPaymentIntentsThatDoNotBelongToAnOrder(): void
    {
        $this->repository->shouldReceive('findFirstWhere')->once()->andReturn(null);
        $this->client->shouldNotReceive('getPaymentIntent');
        $this->completionService->shouldNotReceive('complete');

        $this->service->sync('pi_unknown');
    }

    public function testCompletesTheOrderWhenZiinaReportsTheIntentCompleted(): void
    {
        $intent = $this->intent(ZiinaPaymentIntentStatus::COMPLETED);

        $this->repository->shouldReceive('findFirstWhere')
            ->once()
            ->with([ZiinaPaymentDomainObjectAbstract::PAYMENT_INTENT_ID => 'pi_1'])
            ->andReturn($this->payment(ZiinaPaymentIntentStatus::REQUIRES_PAYMENT_INSTRUMENT));
        $this->client->shouldReceive('getPaymentIntent')->once()->with('pi_1')->andReturn($intent);
        $this->completionService->shouldReceive('complete')->once()->with('pi_1', $intent);
        $this->repository->shouldNotReceive('updateFromArray');

        $this->service->sync('pi_1');
    }

    public function testRecordsStatusChangesThatDoNotCompleteTheOrder(): void
    {
        $this->repository->shouldReceive('findFirstWhere')
            ->once()
            ->andReturn($this->payment(ZiinaPaymentIntentStatus::REQUIRES_PAYMENT_INSTRUMENT));
        $this->client->shouldReceive('getPaymentIntent')
            ->once()
            ->andReturn($this->intent(ZiinaPaymentIntentStatus::FAILED));
        $this->repository->shouldReceive('updateFromArray')
            ->once()
            ->with(7, [ZiinaPaymentDomainObjectAbstract::STATUS => 'failed']);
        $this->completionService->shouldNotReceive('complete');

        $this->service->sync('pi_1');
    }

    public function testDoesNotWriteWhenTheStatusIsUnchanged(): void
    {
        $this->repository->shouldReceive('findFirstWhere')
            ->once()
            ->andReturn($this->payment(ZiinaPaymentIntentStatus::PENDING));
        $this->client->shouldReceive('getPaymentIntent')
            ->once()
            ->andReturn($this->intent(ZiinaPaymentIntentStatus::PENDING));
        $this->repository->shouldNotReceive('updateFromArray');
        $this->completionService->shouldNotReceive('complete');

        $this->service->sync('pi_1');
    }

    public function testStopsRetryingWhenAPaidOrderCannotBeCompleted(): void
    {
        $payment = $this->payment(ZiinaPaymentIntentStatus::PENDING);

        $this->repository->shouldReceive('findFirstWhere')->once()->andReturn($payment);
        $this->client->shouldReceive('getPaymentIntent')
            ->once()
            ->andReturn($this->intent(ZiinaPaymentIntentStatus::COMPLETED));
        $this->completionService->shouldReceive('complete')
            ->once()
            ->andThrow(new CannotAcceptPaymentException('order expired'));
        $this->completionService->shouldReceive('markPaymentCompleted')->once()->with($payment);

        $this->service->sync('pi_1');
    }

    private function payment(ZiinaPaymentIntentStatus $status): ZiinaPaymentDomainObject
    {
        return (new ZiinaPaymentDomainObject)
            ->setId(7)
            ->setOrderId(42)
            ->setPaymentIntentId('pi_1')
            ->setStatus($status->value)
            ->setAmount(2500)
            ->setCurrency('AED')
            ->setRedirectUrl('https://pay.ziina.com/payment_intent/pi_1');
    }

    private function intent(ZiinaPaymentIntentStatus $status): ZiinaPaymentIntentDTO
    {
        return new ZiinaPaymentIntentDTO(
            id: 'pi_1',
            status: $status,
            amountMinorUnit: 2500,
            currencyCode: 'AED',
            redirectUrl: 'https://pay.ziina.com/payment_intent/pi_1',
        );
    }
}
