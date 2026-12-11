"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toaster";
import { Copy, KeyRound, Sparkles } from "lucide-react";
import { PricingTable } from "@/components/system/pricing-table";
import { BuyDialog } from "@/components/system/buy-dialog";
import type { LicenseStatus } from "@/lib/queries/license";
import { SKU_LABELS, trialLine, type Entitlement } from "@/lib/license";

/** Web edition only: the plan as the store reports it; nothing to paste, nothing machine-bound. */
function WebPlan({ entitlement, licensed }: { entitlement?: Entitlement; licensed: boolean }) {
  return (
    <div className="space-y-2 text-sm">
      {licensed ? (
        <p>Pro is active through your purchase on your Vyuha account.</p>
      ) : entitlement?.state === "trial" ? (
        <p className="flex items-start gap-1.5 rounded-md border border-accent/30 bg-accent/5 p-2 text-xs">
          <Sparkles className="mt-0.5 size-3.5 shrink-0 text-accent" />
          <span>
            {entitlement.trialPending
              ? `${trialLine(entitlement)} Every Pro screen is unlocked until then.`
              : `Every Pro screen is unlocked for ${entitlement.trialDaysLeft} more day${entitlement.trialDaysLeft === 1 ? "" : "s"}.`}{" "}
            Your journal itself is free forever.
          </span>
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          {entitlement?.reason ? `${entitlement.reason} ` : ""}Your journal itself is free forever — only advanced analytics need Pro.
        </p>
      )}
      {!licensed && <PricingTable compact />}
    </div>
  );
}

export function LicenseCard({ status, entitlement }: { status: LicenseStatus; entitlement?: Entitlement }) {
  const router = useRouter();
  const [key, setKey] = React.useState("");
  const [pending, setPending] = React.useState(false);

  async function post(payload: object) {
    setPending(true);
    const res = await fetch("/api/license", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({ ok: false, message: "Request failed" }));
    setPending(false);
    if (data.ok) toast.success(data.message ?? "");
    else toast.error(data.message ?? "");
    if (data.ok) {
      setKey("");
      router.refresh();
    }
  }

  return (
    // The id is the landing point for every "/settings#license" deep link (the
    // locked Open-trade button, the Lenses banner). It lives on the Card, not
    // on a wrapper in page.tsx, so reordering the settings page cannot orphan
    // the links again. scroll-mt clears the sticky page header.
    <Card id="license" className="scroll-mt-20">
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="flex items-center gap-2"><KeyRound className="size-4" /> License</CardTitle>
        {status.licensed ? (
          <Badge variant="profit">Licensed</Badge>
        ) : entitlement?.state === "trial" ? (
          <Badge variant="warning">{entitlement.trialPending ? "Pro trial — not started" : `Pro trial — ${entitlement.trialDaysLeft}d left`}</Badge>
        ) : entitlement?.state === "expired-key" ? (
          <Badge variant="warning">Key expired</Badge>
        ) : (
          <Badge variant="secondary">Unlicensed</Badge>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {status.web ? (
          // v5.0 W3a: the web edition has no key to paste and no machine id — Pro comes from the purchase on
          // the store account this app signs in with ("A store refund turns web Pro off.").
          <WebPlan entitlement={entitlement} licensed={status.licensed} />
        ) : status.licensed && status.payload ? (
          <div className="text-sm">
            <p>
              Licensed to <span className="font-medium">{status.payload.email}</span>
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {SKU_LABELS[status.payload.sku] ?? status.payload.sku} · issued {status.payload.issued}
              {status.payload.expires ? ` · expires ${status.payload.expires}` : " · lifetime"} · verified offline
            </p>
            {status.keyId && (
              <p className="mt-1.5 text-xs text-muted-foreground">
                Key ID <span className="font-mono text-foreground">{status.keyId}</span>
                <span className="ml-1.5">— quote this for support (it is not your key).</span>
              </p>
            )}
            <p className="mt-1 text-xs text-muted-foreground">
              {status.boundTo ? (
                <>Locked to this computer (<span className="font-mono">{status.boundTo}</span>). Changing computers needs a re-issued key.</>
              ) : (
                <>Not locked to a computer — this key works on any machine you own.</>
              )}
            </p>
            <Button
              size="sm"
              variant="outline"
              className="mt-3"
              disabled={pending}
              onClick={() => { if (confirm("Remove the license from this machine?")) post({ action: "deactivate" }); }}
            >
              {pending ? "Removing…" : "Remove license"}
            </Button>
          </div>
        ) : (
          <>
            {entitlement?.state === "trial" && (
              <p className="flex items-start gap-1.5 rounded-md border border-accent/30 bg-accent/5 p-2 text-xs">
                <Sparkles className="mt-0.5 size-3.5 shrink-0 text-accent" />
                <span>
                  {entitlement.trialPending
                    ? `${trialLine(entitlement)} Every Pro screen is unlocked until then.`
                    : `Every Pro screen is unlocked for ${entitlement.trialDaysLeft} more day${entitlement.trialDaysLeft === 1 ? "" : "s"} while you evaluate.`}{" "}
                  Your journal itself is free forever — only advanced analytics need a key after the trial.{" "}
                  <BuyDialog trigger={<button type="button" className="text-accent underline-offset-2 hover:underline">Get Vyuha Pro</button>} />
                </span>
              </p>
            )}
            {entitlement?.state === "expired-key" && entitlement.payload && (
              <p className="rounded-md border border-warning/40 bg-warning/10 p-2 text-xs">
                Your {SKU_LABELS[entitlement.payload.sku] ?? entitlement.payload.sku} key for{" "}
                <span className="font-medium">{entitlement.payload.email}</span> expired on{" "}
                {entitlement.payload.expires}. Renew to keep Pro screens after the grace trial.{" "}
                <BuyDialog trigger={<button type="button" className="text-accent underline-offset-2 hover:underline">Renew</button>} />
              </p>
            )}
            {/* What it costs, right where the key is pasted — the question the
                funnel never answered in-app before 2026-08-12. */}
            <PricingTable compact />
            <p className="text-xs text-muted-foreground">
              Paste the <code className="rounded bg-card-hover px-1 py-0.5">VYUHA-…</code> key from your purchase
              email. Activation is fully offline — the key is verified on this machine and never sent anywhere.
            </p>
            <Textarea
              mono
              value={key}
              onChange={(e) => setKey(e.target.value)}
              rows={2}
              placeholder="VYUHA-…"
            />
            <Button size="sm" disabled={pending || !key.trim()} onClick={() => post({ action: "activate", key })}>
              {pending ? "Activating…" : "Activate"}
            </Button>

            {/* Machine ID lives on the ACTIVATION form, because that is the one
                moment the buyer needs it: keys can be locked to one computer,
                and to issue one the seller needs this value first. */}
            <div className="rounded-md border border-border bg-background/40 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    This computer&apos;s Machine ID
                  </div>
                  <div className="mt-0.5 font-mono text-sm">{status.machineId}</div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard?.writeText(status.machineId);
                    toast.success("Machine ID copied.");
                  }}
                >
                  <Copy className="size-3.5" /> Copy
                </Button>
              </div>
              {/* Leads with "you can ignore this": the old wording ("Send this with your
                  order if…") read as an instruction, and the first real buyer — whose key
                  was deliberately unbound — stopped to ask whether the process had changed.
                  Binding is the exception (LICENSE_OPERATIONS.md §6), so the copy says so. */}
              <p className="mt-1.5 text-[0.6875rem] text-muted-foreground">
                Only needed if you have asked for your key to be locked to this one computer. Most keys
                are not — you can ignore this. It is a one-way fingerprint: it contains no personal
                information and never leaves this machine unless you send it.
              </p>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
