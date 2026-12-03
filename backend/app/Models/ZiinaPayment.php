<?php

namespace HiEvents\Models;

use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ZiinaPayment extends BaseModel
{
    protected function getTimestampsEnabled(): bool
    {
        return true;
    }

    public function order(): BelongsTo
    {
        return $this->belongsTo(Order::class);
    }
}
