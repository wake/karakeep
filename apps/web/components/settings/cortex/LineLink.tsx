"use client";

// cortex: binds the signed-in account to LINE. Not part of upstream Karakeep.
// shortcut: strings are hardcoded in zh-TW, move to the locale files if other languages are needed.
import { useSearchParams } from "next/navigation";
import { ActionButton } from "@/components/ui/action-button";
import { toast } from "@/components/ui/sonner";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createAuthClient } from "better-auth/react";

import { SettingsRow, SettingsRows, SettingsSection } from "../SettingsPage";

const PROVIDER_ID = "custom";
const RETURN_URL = "/settings/info";

const authClient = createAuthClient();

export function LineLink() {
  const linkError = useSearchParams().get("error");

  const accounts = useQuery({
    queryKey: ["cortex", "linked-accounts"],
    queryFn: async () => {
      const result = await authClient.listAccounts();
      if (result.error) {
        throw new Error(result.error.message);
      }
      return result.data;
    },
  });
  const line = accounts.data?.find((a) => a.providerId === PROVIDER_ID);
  const linked = !!line;

  const mutator = useMutation({
    mutationFn: async () => {
      const result = line
        ? await authClient.unlinkAccount({
            providerId: PROVIDER_ID,
            accountId: line.id,
          })
        : // Redirects to LINE, and LINE sends the browser back here.
          await authClient.linkSocial({
            provider: PROVIDER_ID,
            callbackURL: RETURN_URL,
            errorCallbackURL: RETURN_URL,
          });
      if (result.error) {
        throw new Error(result.error.message);
      }
    },
    onSuccess: () => accounts.refetch(),
    onError: (e) => toast({ description: e.message, variant: "destructive" }),
  });

  return (
    <SettingsSection id="line" title="LINE 登入">
      <SettingsRows>
        <SettingsRow
          label="LINE 帳號"
          description={
            linkError
              ? `綁定失敗（${linkError}）`
              : linked
                ? "已綁定，可以在登入頁用 LINE 登入。"
                : "綁定後可以在登入頁用 LINE 登入。"
          }
        >
          <ActionButton
            type="button"
            variant={linked ? "outline" : "default"}
            disabled={!accounts.isSuccess}
            loading={mutator.isPending}
            onClick={() => mutator.mutate()}
          >
            {linked ? "解除綁定" : "綁定 LINE"}
          </ActionButton>
        </SettingsRow>
      </SettingsRows>
    </SettingsSection>
  );
}
