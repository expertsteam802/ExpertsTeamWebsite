import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ArrowUpRight, LoaderCircle } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { createFlutterwaveStudioCheckout } from "@/lib/offerwall.functions";

type PlanCode = "starter" | "pro";

export function StudioPlanCheckoutButton({
  planCode,
  className,
  children,
}: {
  planCode: PlanCode;
  className?: string;
  children: ReactNode;
}) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const createCheckout = useServerFn(createFlutterwaveStudioCheckout);
  const [pending, setPending] = useState(false);

  async function startCheckout() {
    if (!user) {
      await navigate({ to: "/auth" });
      return;
    }
    if (pending) return;
    setPending(true);
    try {
      const result = await createCheckout({ data: { planCode } });
      window.location.assign(result.checkoutUrl);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not start secure checkout.");
      setPending(false);
    }
  }

  return (
    <Button type="button" className={className} onClick={startCheckout} disabled={pending}>
      {pending ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <ArrowUpRight className="mr-2 h-4 w-4" />}
      {pending ? "Preparing secure checkout…" : children}
    </Button>
  );
}
