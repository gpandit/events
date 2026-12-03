import React, {useState} from "react";
import {useNavigate, useParams} from "react-router";
import {useGetEventPublic} from "../../../../queries/useGetEventPublic.ts";
import {CheckoutContent} from "../../../layouts/Checkout/CheckoutContent";
import {CheckoutStepTitle} from "../../../layouts/Checkout/CheckoutStepTitle";
import {StripePaymentMethod} from "./PaymentMethods/Stripe";
import {OfflinePaymentMethod} from "./PaymentMethods/Offline";
import {ZiinaPaymentMethod} from "./PaymentMethods/Ziina";
import {PaymentProcessingFee} from "./PaymentProcessingFee";
import {Event, PaymentProvider} from "../../../../types.ts";
import {Button, Group, Text} from "@mantine/core";
import {IconBuildingBank, IconCreditCard, IconLock, IconWallet} from "@tabler/icons-react";
import {formatCurrency} from "../../../../utilites/currency.ts";
import {t, Trans} from "@lingui/macro";
import {useGetOrderPublic} from "../../../../queries/useGetOrderPublic.ts";
import {
    useTransitionOrderToOfflinePaymentPublic
} from "../../../../mutations/useTransitionOrderToOfflinePaymentPublic.ts";
import {
    useCreateZiinaPaymentIntentPublic
} from "../../../../mutations/useCreateZiinaPaymentIntentPublic.ts";
import {Card} from "../../../common/Card";
import {InlineOrderSummary} from "../../../common/InlineOrderSummary";
import {showError} from "../../../../utilites/notifications.tsx";
import {getConfig} from "../../../../utilites/config.ts";
import classes from "./Payment.module.scss";
import {trackEvent, AnalyticsEvents} from "../../../../utilites/analytics.ts";

const Payment = () => {
    const navigate = useNavigate();
    const {eventId, orderShortId} = useParams();
    const {data: event, isFetched: isEventFetched} = useGetEventPublic(eventId);
    const {data: order, isFetched: isOrderFetched} = useGetOrderPublic(eventId, orderShortId, ['event']);
    const isLoading = !isOrderFetched;
    const checkoutEvent = order?.event || event;
    const [isPaymentLoading, setIsPaymentLoading] = useState(false);
    const [activePaymentMethod, setActivePaymentMethod] = useState<PaymentProvider | null>(null);
    const [amountVersion, setAmountVersion] = useState(0);
    const [submitHandler, setSubmitHandler] = useState<(() => Promise<void>) | null>(null);
    const transitionOrderToOfflinePaymentMutation = useTransitionOrderToOfflinePaymentPublic();
    const createZiinaPaymentIntentMutation = useCreateZiinaPaymentIntentPublic();

    const paymentMethodTabs = [
        {provider: 'STRIPE' as PaymentProvider, label: t`Online`, icon: <IconWallet size={18}/>},
        {provider: 'ZIINA' as PaymentProvider, label: t`Ziina`, icon: <IconCreditCard size={18}/>},
        {provider: 'OFFLINE' as PaymentProvider, label: t`Offline`, icon: <IconBuildingBank size={18}/>},
    ].filter(tab => event?.settings?.payment_providers?.includes(tab.provider));

    const isStripeEnabled = event?.settings?.payment_providers?.includes('STRIPE');
    const isZiinaEnabled = event?.settings?.payment_providers?.includes('ZIINA');
    const isOfflineEnabled = event?.settings?.payment_providers?.includes('OFFLINE');
    const enabledPaymentMethods = paymentMethodTabs.map(tab => tab.provider).join(',');

    React.useEffect(() => {
        // Automatically set the first available payment method
        setActivePaymentMethod(paymentMethodTabs[0]?.provider ?? null);
    }, [enabledPaymentMethods]);

    React.useEffect(() => {
        // Scroll to top when payment page loads
        window?.scrollTo(0, 0);
    }, []);

    const handleParentSubmit = () => {
        if (submitHandler) {
            setIsPaymentLoading(true);
            submitHandler().finally(() => setIsPaymentLoading(false));
        }
    };

    const handleSubmit = async () => {
        if (activePaymentMethod === 'STRIPE') {
            handleParentSubmit();
        } else if (activePaymentMethod === 'ZIINA') {
            setIsPaymentLoading(true);

            await createZiinaPaymentIntentMutation.mutateAsync({
                eventId,
                orderShortId
            }, {
                onSuccess: ({redirect_url}) => {
                    window.location.assign(redirect_url);
                },
                onError: (error: any) => {
                    setIsPaymentLoading(false);
                    showError(error.response?.data?.message || t`We could not start your Ziina payment. Please try again or use another payment method.`);
                }
            });
        } else if (activePaymentMethod === 'OFFLINE') {
            setIsPaymentLoading(true);

            await transitionOrderToOfflinePaymentMutation.mutateAsync({
                eventId,
                orderShortId
            }, {
                onSuccess: () => {
                    const totalCents = Math.round((order?.total_gross || 0) * 100);
                    trackEvent(AnalyticsEvents.PURCHASE_COMPLETED_OFFLINE, { value: totalCents });
                    navigate(`/checkout/${eventId}/${orderShortId}/summary`);
                },
                onError: (error: any) => {
                    setIsPaymentLoading(false);
                    showError(error.response?.data?.message || t`Offline payment failed. Please try again or contact the event organizer.`);
                }
            });
        }
    };

    if (paymentMethodTabs.length === 0 && isOrderFetched && isEventFetched) {
        return (
            <CheckoutContent>
                <Card>
                    {t`No payment methods are currently available. Please contact the event organizer for assistance.`}
                </Card>
            </CheckoutContent>
        );
    }

    return (
        <>
            <CheckoutContent>
                <CheckoutStepTitle title={t`Payment`} subtitle={t`Next: review your order`}/>

                {(checkoutEvent && order) && (
                    <InlineOrderSummary event={checkoutEvent} order={order} defaultExpanded={false}/>
                )}
                {isStripeEnabled && (
                    <div style={{display: activePaymentMethod === 'STRIPE' ? 'block' : 'none'}}>
                        <StripePaymentMethod enabled={true} setSubmitHandler={setSubmitHandler} amountVersion={amountVersion}/>
                    </div>
                )}

                {(isStripeEnabled && activePaymentMethod === 'STRIPE' && order?.is_payment_required) && (
                    <PaymentProcessingFee
                        eventId={eventId}
                        orderShortId={orderShortId}
                        onCoverageChanged={() => setAmountVersion(version => version + 1)}
                    />
                )}

                {isZiinaEnabled && (
                    <div style={{display: activePaymentMethod === 'ZIINA' ? 'block' : 'none'}}>
                        <ZiinaPaymentMethod/>
                    </div>
                )}

                {isOfflineEnabled && (
                    <div style={{display: activePaymentMethod === 'OFFLINE' ? 'block' : 'none'}}>
                        <OfflinePaymentMethod event={checkoutEvent as Event}/>
                    </div>
                )}

                {paymentMethodTabs.length > 1 && (
                    <div className={classes.paymentMethodSelector}>
                        <Text size="sm" c="dimmed" className={classes.paymentMethodLabel}>
                            {t`Payment method`}
                        </Text>
                        <div className={classes.paymentMethodTabs}>
                            {paymentMethodTabs.map(tab => (
                                <button
                                    key={tab.provider}
                                    type="button"
                                    className={`${classes.paymentMethodTab} ${activePaymentMethod === tab.provider ? classes.active : ''}`}
                                    onClick={() => setActivePaymentMethod(tab.provider)}
                                >
                                    {tab.icon}
                                    <span>{tab.label}</span>
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                <div className={classes.checkoutActions}>
                    <Button
                        className={classes.continueButton}
                        loading={isLoading || isPaymentLoading}
                        onClick={handleSubmit}
                        data-testid={activePaymentMethod === 'OFFLINE' ? 'offline-payment-button' : undefined}
                    >
                        {order?.is_payment_required ? (
                            <Group gap={8} wrap="nowrap">
                                <IconLock size={16}/>
                                <Text fw={600}>{t`Pay`} {formatCurrency(order.total_gross, order.currency)}</Text>
                            </Group>
                        ) : t`Complete Payment`}
                    </Button>
                    {getConfig('VITE_TOS_URL') && (
                        <p className={classes.tosNotice}>
                            <Trans>
                                By continuing, you agree to the{' '}
                                <a
                                    href={getConfig('VITE_TOS_URL', '/terms-of-service') as string}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                >
                                    {getConfig('VITE_APP_NAME', 'Hi.Events')} Terms of Service
                                </a>
                            </Trans>
                        </p>
                    )}
                </div>
            </CheckoutContent>
        </>
    );
}

export default Payment;
