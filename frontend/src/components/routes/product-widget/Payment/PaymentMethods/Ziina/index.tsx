import {Card} from "../../../../../common/Card";
import {t} from "@lingui/macro";

export const ZiinaPaymentMethod = () => {
    return (
        <div>
            <h2>{t`Pay with Ziina`}</h2>
            <Card>
                {t`You will be redirected to Ziina to complete your payment securely, then brought back here.`}
            </Card>
        </div>
    );
};
