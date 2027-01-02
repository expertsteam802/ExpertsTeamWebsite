import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { toast } from "sonner";

import { useAuth } from "@/hooks/use-auth";
import { verifyFlutterwaveStudioReturn } from "@/lib/billing.functions";

export function FlutterwavePaymentReturn() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const verifyPayment = useServerFn(verifyFlutterwaveStudioReturn);
  const handled = useRef(false);

  useEffect(() => {
    if (!user || handled.current) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("payment") !== "return") return;
    handled.current = true;

    const status = params.get("status");
    const transactionId = params.get("transaction_id");
    const txRef = params.get("tx_ref");
    if (status !== "successful" || !transactionId || !txRef) {
      window.history.replaceState(window.history.state, "", window.location.pathname);
      toast.info("Payment was not confirmed. If your wallet shows a debit, keep the transaction reference and contact support.");
      return;
    }

    void verifyPayment({ data: { transactionId, txRef } })
      .then(() => {
        // Clear the callback only after the server has verified and settled it.
        // If verification temporarily fails, a page refresh can safely retry it;
        // the settlement RPC is idempotent for the same Flutterwave transaction.
        window.history.replaceState(window.history.state, "", window.location.pathname);
        toast.success("Thank you. Your plan is active and your credits are ready.");
        void queryClient.invalidateQueries({ queryKey: ["studio-usage", user.id] });
        return queryClient.invalidateQueries({ queryKey: ["profile", user.id] });
      })
      .catch((error: unknown) => {
        toast.error(
          (error instanceof Error ? error.message : "Payment confirmation is still pending.") +
          " Refresh this page to retry verification. Do not pay again.",
        );
      });
  }, [user, verifyPayment, queryClient]);

  return null;
}
