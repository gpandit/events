<?php

namespace HiEvents\Http\Actions\Orders\Payment\Ziina;

use HiEvents\Exceptions\Ziina\ZiinaApiException;
use HiEvents\Exceptions\Ziina\ZiinaConfigurationException;
use HiEvents\Http\Actions\BaseAction;
use HiEvents\Services\Application\Handlers\Order\Payment\Ziina\CreateZiinaPaymentIntentHandler;
use Illuminate\Http\JsonResponse;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

class CreateZiinaPaymentIntentActionPublic extends BaseAction
{
    public function __construct(
        private readonly CreateZiinaPaymentIntentHandler $createZiinaPaymentIntentHandler,
    ) {}

    /**
     * @throws Throwable
     */
    public function __invoke(int $eventId, string $orderShortId): JsonResponse
    {
        try {
            $redirectUrl = $this->createZiinaPaymentIntentHandler->handle($orderShortId);
        } catch (ZiinaApiException|ZiinaConfigurationException $exception) {
            logger()->error('Failed to create Ziina payment intent', [
                'order_short_id' => $orderShortId,
                'message' => $exception->getMessage(),
            ]);

            return $this->errorResponse(
                __('We could not start your Ziina payment. Please try again or use another payment method.'),
                Response::HTTP_UNPROCESSABLE_ENTITY,
            );
        }

        return $this->jsonResponse(['redirect_url' => $redirectUrl]);
    }
}
