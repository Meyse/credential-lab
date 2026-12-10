/**
 * PROVISIONAL pass format. No agreed format exists yet; change it here only.
 * Choice: a pass is a normal signed attestation (same MMR + signature format as a
 * credential). It differs only by:
 *  - ATTESTATION_TYPE leaf = "pass/<kind>"  (credentials use "credential/<template>")
 *  - a `pass.kind` leaf with the same <kind>
 *  - claims are short yes/no or tier values, not document data
 */
export type ItemKind = "credential" | "pass";

export function attestationType(kind: ItemKind, templateId: string): string {
  return `${kind}/${templateId}`;
}

export function parseAttestationType(value: string): { kind: ItemKind; templateId: string } | null {
  const m = /^(credential|pass)\/([a-z0-9-]+)$/.exec(value);
  return m ? { kind: m[1] as ItemKind, templateId: m[2] } : null;
}
