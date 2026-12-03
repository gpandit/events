<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('ziina_payments', function (Blueprint $table) {
            $table->id();
            $table->foreignId('order_id')->constrained('orders');
            $table->string('payment_intent_id')->unique();
            $table->string('status', 40);
            $table->unsignedBigInteger('amount');
            $table->string('currency', 3);
            $table->text('redirect_url');
            $table->timestamps();

            $table->index('order_id', 'ziina_payments_order_id_index');
            $table->index(['status', 'created_at'], 'ziina_payments_status_created_at_index');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('ziina_payments');
    }
};
