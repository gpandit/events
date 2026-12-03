<?php

namespace HiEvents\Http\Actions\Common\Webhooks;

use HiEvents\Exceptions\Ziina\InvalidZiinaWebhookException;
use HiEvents\Http\Actions\BaseAction;
use HiEvents\Http\ResponseCodes;
use HiEvents\Services\Application\Handlers\Order\Payment\Ziina\IncomingZiinaWebhookHandler;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

class ZiinaIncomingWebhookAction extends BaseAction
{
    public function __construct(
        private readonly IncomingZiinaWebhookHandler $incomingZiinaWebhookHandler,
    ) {}

    public function __invoke(Request $request): Response
    {
        try {
            $this->incomingZiinaWebhookHandler->handle(
                payload: $request->getContent(),
                signature: $request->header('X-Hmac-Signature'),
            );
        } catch (InvalidZiinaWebhookException $exception) {
            logger()->warning('Rejected Ziina webhook', ['message' => $exception->getMessage()]);

            return $this->noContentResponse(ResponseCodes::HTTP_BAD_REQUEST);
        }

        return $this->noContentResponse();
    }
}
