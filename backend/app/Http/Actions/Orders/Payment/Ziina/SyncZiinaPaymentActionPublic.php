<?php

namespace HiEvents\Http\Actions\Orders\Payment\Ziina;

use HiEvents\Exceptions\Ziina\ZiinaApiException;
use HiEvents\Exceptions\Ziina\ZiinaConfigurationException;
use HiEvents\Http\Actions\BaseAction;
use HiEvents\Services\Application\Handlers\Order\Payment\Ziina\SyncZiinaPaymentHandler;
use Illuminate\Http\Response;
use Symfony\Component\HttpFoundation\Response as SymfonyResponse;
use Throwable;

class SyncZiinaPaymentActionPublic extends BaseAction
{
    public function __construct(
        private readonly SyncZiinaPaymentHandler $syncZiinaPaymentHandler,
    ) {}

    /**
     * @throws Throwable
     */
    public function __invoke(int $eventId, string $orderShortId): Response
    {
        try {
            $this->syncZiinaPaymentHandler->handle($orderShortId);
        } catch (ZiinaApiException|ZiinaConfigurationException $exception) {
            logger()->error('Failed to sync Ziina payment', [
                'order_short_id' => $orderShortId,
                'message' => $exception->getMessage(),
            ]);

            return $this->noContentResponse(SymfonyResponse::HTTP_BAD_GATEWAY);
        }

        return $this->noContentResponse();
    }
}
