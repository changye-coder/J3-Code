import {
  CollaborationModelProfileCostTier,
  CollaborationModelProfileTier,
  type CollaborationModelProfile,
  type CollaborationModelProfiles,
} from "@t3tools/contracts/settings";
import { isManagedSettingPath, type ManagedPolicySummary } from "@t3tools/contracts/managedPolicy";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type ServerProviderModel } from "@t3tools/contracts/server";
import { T, useGT } from "gt-react";
import { PlusIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";

import { useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const MAX_STRENGTHS = 6;
const MAX_AVOID_FOR = 4;
const MAX_TAG_LENGTH = 48;
const MAX_EFFORT_LENGTH = 32;
const MAX_NOTE_LENGTH = 120;
const MAX_PROFILE_KEY_LENGTH = 160;
const RESERVED_PROFILE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const AVOID_FOR_PRESETS = ["review", "trivial", "auto-assignment"] as const;
const AVOID_FOR_PRESET_SET: ReadonlySet<string> = new Set(AVOID_FOR_PRESETS);
const EFFORT_SLOTS = ["light", "standard", "heavy"] as const;
type EffortSlot = (typeof EFFORT_SLOTS)[number];
const GLOBAL_SCOPE = "__global__";
const CUSTOM_KEY_MODE = "__custom_key__";
const EFFORT_UNSET = "__unset__";

interface CatalogModelProvider {
  readonly entry: ProviderInstanceEntry;
  readonly model: ServerProviderModel;
}

interface CatalogModel {
  readonly slug: string;
  readonly name: string;
  readonly providers: ReadonlyArray<CatalogModelProvider>;
}

interface ResolvedProfileKey {
  readonly instanceId: string;
  readonly modelSlug: string;
}

interface LegacyOverrideKey {
  readonly legacyKey: string;
  readonly canonicalKey: string;
  readonly instanceId: string;
  readonly modelSlug: string;
}

type ModelProfilePatch = Readonly<Record<string, CollaborationModelProfile | null>>;

interface SaveProfileCallbacks {
  readonly onSaved: () => void;
  readonly onFailed: () => void;
}

interface ConfiguredProfileRow {
  readonly kind: "configured";
  readonly key: string;
  readonly profile: CollaborationModelProfile;
  readonly parsedOverride: ResolvedProfileKey | null;
  readonly catalogModel: CatalogModel | undefined;
  readonly providers: ReadonlyArray<CatalogModelProvider>;
  readonly modelName: string | undefined;
  readonly instanceLabel: string | undefined;
}

interface UnconfiguredProfileRow {
  readonly kind: "unconfigured";
  readonly key: string;
  readonly catalogModel: CatalogModel;
  readonly providers: ReadonlyArray<CatalogModelProvider>;
}

type ProfileRow = ConfiguredProfileRow | UnconfiguredProfileRow;

type EditorSession =
  | {
      readonly kind: "add";
      readonly initialSlug?: string;
      readonly initialInstanceId?: string;
    }
  | { readonly kind: "edit"; readonly key: string };

interface EffortOption {
  readonly id: string;
  readonly label: string;
}

interface ProfileDraft {
  readonly tier: CollaborationModelProfileTier;
  readonly costTier: CollaborationModelProfileCostTier;
  readonly strengths: ReadonlyArray<string>;
  readonly avoidFor: ReadonlyArray<string>;
  readonly effort: Readonly<Record<EffortSlot, string>>;
  readonly note: string;
}

function parseOverrideKey(
  key: string,
  entries: ReadonlyArray<ProviderInstanceEntry>,
): ResolvedProfileKey | null {
  const sorted = [...entries].toSorted(
    (left, right) => right.instanceId.length - left.instanceId.length,
  );
  for (const entry of sorted) {
    const prefix = `${entry.instanceId}:`;
    if (!key.startsWith(prefix)) continue;
    const rest = key.slice(prefix.length);
    const modelSlug = rest.startsWith(":") ? rest.slice(1) : rest;
    if (modelSlug.length > 0) return { instanceId: entry.instanceId, modelSlug };
  }
  return null;
}

function overrideKeysFor(instanceId: string, modelSlug: string): ReadonlyArray<string> {
  return [`${instanceId}:${modelSlug}`, `${instanceId}::${modelSlug}`];
}

// The runtime resolves instance overrides with the single-colon key, so double-colon keys are
// legacy and need an explicit atomic migration on save.
function detectLegacyOverrideKey(
  key: string,
  entries: ReadonlyArray<ProviderInstanceEntry>,
): LegacyOverrideKey | null {
  const sorted = [...entries].toSorted(
    (left, right) => right.instanceId.length - left.instanceId.length,
  );
  for (const entry of sorted) {
    const prefix = `${entry.instanceId}::`;
    if (!key.startsWith(prefix)) continue;
    const modelSlug = key.slice(prefix.length);
    if (modelSlug.length > 0) {
      return {
        legacyKey: key,
        canonicalKey: `${entry.instanceId}:${modelSlug}`,
        instanceId: entry.instanceId,
        modelSlug,
      };
    }
  }
  return null;
}

function serializeProfile(profile: CollaborationModelProfile | undefined): string {
  return JSON.stringify(profile ?? null);
}

function buildCatalogModels(
  entries: ReadonlyArray<ProviderInstanceEntry>,
): ReadonlyArray<CatalogModel> {
  const bySlug = new Map<
    string,
    { slug: string; name: string; providers: Array<CatalogModelProvider> }
  >();
  for (const entry of entries) {
    if (!entry.enabled) continue;
    for (const model of entry.models) {
      let item = bySlug.get(model.slug);
      if (item === undefined) {
        item = { slug: model.slug, name: model.name, providers: [] };
        bySlug.set(model.slug, item);
      }
      if (
        !item.providers.some(
          (provider) =>
            provider.entry.instanceId === entry.instanceId && provider.model.slug === model.slug,
        )
      ) {
        item.providers.push({ entry, model });
      }
    }
  }
  return [...bySlug.values()];
}

function buildProfileRows(
  entries: ReadonlyArray<ProviderInstanceEntry>,
  profiles: CollaborationModelProfiles,
  catalogModels: ReadonlyArray<CatalogModel>,
): ReadonlyArray<ProfileRow> {
  const catalogBySlug = new Map(catalogModels.map((model) => [model.slug, model] as const));
  const rows: Array<ProfileRow> = [];
  for (const [key, profile] of Object.entries(profiles)) {
    const parsedOverride = parseOverrideKey(key, entries);
    const slug = parsedOverride?.modelSlug ?? key;
    const catalogModel = catalogBySlug.get(slug);
    let providers: ReadonlyArray<CatalogModelProvider> = [];
    if (parsedOverride !== null) {
      const entry = entries.find((candidate) => candidate.instanceId === parsedOverride.instanceId);
      const model = entry?.models.find((candidate) => candidate.slug === parsedOverride.modelSlug);
      if (entry !== undefined && model !== undefined) {
        providers = [{ entry, model }];
      } else {
        providers =
          catalogModel?.providers.filter(
            (provider) => provider.entry.instanceId === parsedOverride.instanceId,
          ) ?? [];
      }
    } else {
      providers = catalogModel?.providers ?? [];
    }
    const instanceLabel =
      parsedOverride === null
        ? undefined
        : (entries.find((entry) => entry.instanceId === parsedOverride.instanceId)?.displayName ??
          parsedOverride.instanceId);
    rows.push({
      kind: "configured",
      key,
      profile,
      parsedOverride,
      catalogModel,
      providers,
      modelName: providers[0]?.model.name ?? catalogModel?.name,
      instanceLabel,
    });
  }
  for (const catalogModel of catalogModels) {
    if (Object.hasOwn(profiles, catalogModel.slug)) continue;
    const hasOverride = catalogModel.providers.some((provider) =>
      overrideKeysFor(provider.entry.instanceId, catalogModel.slug).some((key) =>
        Object.hasOwn(profiles, key),
      ),
    );
    if (hasOverride) continue;
    rows.push({
      kind: "unconfigured",
      key: catalogModel.slug,
      catalogModel,
      providers: catalogModel.providers,
    });
  }
  return rows;
}

function modelsForProfileKey(
  key: string,
  entries: ReadonlyArray<ProviderInstanceEntry>,
  catalogModels: ReadonlyArray<CatalogModel>,
): ReadonlyArray<ServerProviderModel> {
  const parsedOverride = parseOverrideKey(key, entries);
  const slug = parsedOverride?.modelSlug ?? key;
  const catalogModel = catalogModels.find((model) => model.slug === slug);
  if (catalogModel === undefined) return [];
  if (parsedOverride !== null) {
    return catalogModel.providers
      .filter((provider) => provider.entry.instanceId === parsedOverride.instanceId)
      .map((provider) => provider.model);
  }
  return catalogModel.providers.map((provider) => provider.model);
}

function findReasoningEffortOptions(
  models: ReadonlyArray<ServerProviderModel>,
): ReadonlyArray<EffortOption> {
  const options = new Map<string, string>();
  for (const model of models) {
    const descriptors = model.capabilities?.optionDescriptors ?? [];
    const descriptor =
      descriptors.find(
        (candidate) => candidate.type === "select" && candidate.role === "reasoning",
      ) ??
      descriptors.find(
        (candidate) => candidate.type === "select" && /reasoning|effort/iu.test(candidate.id),
      );
    if (descriptor?.type !== "select") continue;
    for (const option of descriptor.options) {
      if (!options.has(option.id)) options.set(option.id, option.label);
    }
  }
  return [...options.entries()].map(([id, label]) => ({ id, label }));
}

function draftFromProfile(profile: CollaborationModelProfile | undefined): ProfileDraft {
  return {
    tier: profile?.tier ?? "balanced",
    costTier: profile?.costTier ?? "medium",
    strengths: profile?.strengths ?? [],
    avoidFor: profile?.avoidFor ?? [],
    effort: {
      light: profile?.recommendedEffort?.light ?? "",
      standard: profile?.recommendedEffort?.standard ?? "",
      heavy: profile?.recommendedEffort?.heavy ?? "",
    },
    note: profile?.note ?? "",
  };
}

function providerSummary(providers: ReadonlyArray<CatalogModelProvider>): string {
  return [...new Set(providers.map((provider) => provider.entry.displayName))].join(" · ");
}

export function CollaborationModelProfilesSection({
  environmentId,
  profiles,
  entries,
  canWrite,
  managedPolicy,
}: {
  readonly environmentId: EnvironmentId;
  readonly profiles: CollaborationModelProfiles;
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly canWrite: boolean;
  readonly managedPolicy?: ManagedPolicySummary | undefined;
}) {
  const gt = useGT();
  const setting = useSearchableSetting();
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const [session, setSession] = useState<EditorSession | null>(null);
  const profilesManagedLocked = isManagedSettingPath(managedPolicy, "collaboration.modelProfiles");
  const canWriteSection = canWrite && !profilesManagedLocked;
  const isKeyManagedLocked = (key: string) =>
    profilesManagedLocked ||
    isManagedSettingPath(managedPolicy, `collaboration.modelProfiles.${key}`);
  const canWriteKey = (key: string) => canWrite && !isKeyManagedLocked(key);
  const catalogModels = buildCatalogModels(entries);
  const rows = buildProfileRows(entries, profiles, catalogModels);
  const tierLabels = {
    frontier: gt`Frontier`,
    balanced: gt`Balanced`,
    fast: gt`Fast`,
  } satisfies Record<CollaborationModelProfileTier, string>;
  const costTierLabels = {
    high: gt`High`,
    medium: gt`Medium`,
    low: gt`Low`,
    payg: gt`Pay as you go`,
  } satisfies Record<CollaborationModelProfileCostTier, string>;
  const searchSetting = setting("collaboration-model-profiles");

  const closeSession = (target: EditorSession) => {
    setSession((current) => (current === target ? null : current));
  };
  const saveProfile = (patch: ModelProfilePatch, callbacks: SaveProfileCallbacks) => {
    const patchLocked = Object.keys(patch).some((key) => isKeyManagedLocked(key));
    if (!canWrite || patchLocked) {
      callbacks.onFailed();
      return;
    }
    updateSettings(
      { collaboration: { modelProfiles: patch } },
      { onSaved: callbacks.onSaved, onFailed: callbacks.onFailed },
    );
  };
  const resetProfile = (key: string) => {
    if (!canWriteKey(key)) return;
    updateSettings({ collaboration: { modelProfiles: { [key]: null } } });
  };

  return (
    <>
      <SettingsSection
        id={searchSetting.id}
        title={searchSetting.title}
        description={
          profilesManagedLocked && managedPolicy?.organization ? (
            <>
              <T>
                Hints smart dispatch uses when choosing workers. Profiles keyed by model slug apply
                across providers; instanceId:model overrides one provider. Run /sync-model-profiles
                in chat to refresh profiles from the last 90 days of local runs.
              </T>{" "}
              {gt`Managed by ${{ organization: managedPolicy.organization }}.`}
            </>
          ) : (
            <T>
              Hints smart dispatch uses when choosing workers. Profiles keyed by model slug apply
              across providers; instanceId:model overrides one provider. Run /sync-model-profiles in
              chat to refresh profiles from the last 90 days of local runs.
            </T>
          )
        }
        headerAction={
          <Button
            size="xs"
            variant="outline"
            disabled={!canWriteSection}
            onClick={() => setSession({ kind: "add" })}
          >
            <PlusIcon />
            <T>Add model profile</T>
          </Button>
        }
      >
        {rows.length === 0 ? (
          <p className="px-4 py-4 text-center text-xs text-muted-foreground">
            <T>No models from enabled providers yet.</T>
          </p>
        ) : (
          <div className="p-2">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    <T>Model</T>
                  </TableHead>
                  <TableHead>
                    <T>Profile</T>
                  </TableHead>
                  <TableHead>
                    <T>Avoid for</T>
                  </TableHead>
                  <TableHead>
                    <span className="sr-only">
                      <T>Actions</T>
                    </span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow
                    key={row.kind === "configured" ? `configured:${row.key}` : `model:${row.key}`}
                  >
                    <TableCell>
                      <div className="flex min-w-44 flex-col gap-1">
                        <span className="font-medium text-foreground">
                          {row.kind === "configured"
                            ? (row.modelName ?? row.key)
                            : row.catalogModel.name}
                        </span>
                        <span className="font-mono text-2xs break-all text-muted-foreground">
                          {row.key}
                        </span>
                        <div className="flex flex-wrap items-center gap-1">
                          {row.kind === "configured" && row.parsedOverride !== null ? (
                            <Badge variant="info" size="sm">
                              <T>Instance override</T>
                            </Badge>
                          ) : row.kind === "configured" ? (
                            <Badge variant="outline" size="sm">
                              <T>Shared model</T>
                            </Badge>
                          ) : null}
                          {row.kind === "configured" &&
                          row.parsedOverride !== null &&
                          row.instanceLabel ? (
                            <span className="text-2xs text-muted-foreground">
                              {row.instanceLabel}
                            </span>
                          ) : providerSummary(row.providers) ? (
                            <span className="text-2xs text-muted-foreground">
                              {providerSummary(row.providers)}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      {row.kind === "configured" ? (
                        <div className="flex flex-col gap-1">
                          <div className="flex flex-wrap gap-1">
                            <Badge
                              variant={row.profile.tier === "frontier" ? "info" : "secondary"}
                              size="sm"
                            >
                              {tierLabels[row.profile.tier]}
                            </Badge>
                            <Badge variant="outline" size="sm">
                              {costTierLabels[row.profile.costTier]}
                            </Badge>
                          </div>
                          {row.profile.note ? (
                            <span className="max-w-72 truncate text-2xs text-muted-foreground">
                              {row.profile.note}
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        <Badge variant="outline" size="sm">
                          <T>Not configured</T>
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      {row.kind === "configured" ? (
                        <div className="flex max-w-44 flex-wrap gap-1">
                          {row.profile.avoidFor === undefined || row.profile.avoidFor.length === 0
                            ? "-"
                            : row.profile.avoidFor.map((tag) => (
                                <Badge key={tag} variant="warning" size="sm">
                                  {tag}
                                </Badge>
                              ))}
                        </div>
                      ) : (
                        "-"
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        {row.kind === "configured" ? (
                          <>
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={!canWriteKey(row.key)}
                              aria-label={gt`Edit profile for ${{ key: row.key }}`}
                              onClick={() => setSession({ kind: "edit", key: row.key })}
                            >
                              <T>Edit</T>
                            </Button>
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={!canWriteKey(row.key)}
                              aria-label={gt`Reset profile for ${{ key: row.key }}`}
                              onClick={() => resetProfile(row.key)}
                            >
                              <T>Reset</T>
                            </Button>
                          </>
                        ) : (
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={!canWriteKey(row.key)}
                            aria-label={gt`Configure profile for ${{ key: row.key }}`}
                            onClick={() => setSession({ kind: "add", initialSlug: row.key })}
                          >
                            <T>Configure</T>
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </SettingsSection>
      <Dialog
        open={session !== null}
        onOpenChange={(open) => {
          if (!open) setSession(null);
        }}
      >
        <DialogPopup className="max-w-2xl">
          {session === null ? null : (
            <ProfileEditor
              key={
                session.kind === "edit"
                  ? `edit:${session.key}`
                  : `add:${session.initialSlug ?? ""}:${session.initialInstanceId ?? ""}`
              }
              session={session}
              profiles={profiles}
              entries={entries}
              catalogModels={catalogModels}
              canWrite={canWriteSection}
              isKeyManagedLocked={isKeyManagedLocked}
              onClose={() => closeSession(session)}
              onSave={saveProfile}
            />
          )}
        </DialogPopup>
      </Dialog>
    </>
  );
}

function ProfileEditor({
  session,
  profiles,
  entries,
  catalogModels,
  canWrite,
  isKeyManagedLocked,
  onClose,
  onSave,
}: {
  readonly session: EditorSession;
  readonly profiles: CollaborationModelProfiles;
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly catalogModels: ReadonlyArray<CatalogModel>;
  readonly canWrite: boolean;
  readonly isKeyManagedLocked: (key: string) => boolean;
  readonly onClose: () => void;
  readonly onSave: (patch: ModelProfilePatch, callbacks: SaveProfileCallbacks) => void;
}) {
  const gt = useGT();
  const formId = useId();
  const modelSelectId = useId();
  const keyInputId = useId();
  const scopeSelectId = useId();
  const tierSelectId = useId();
  const costTierSelectId = useId();
  const strengthInputId = useId();
  const avoidInputId = useId();
  const noteInputId = useId();
  const currentProfile =
    session.kind === "edit" && Object.hasOwn(profiles, session.key)
      ? profiles[session.key]
      : undefined;
  const legacyMigration =
    session.kind === "edit" ? detectLegacyOverrideKey(session.key, entries) : null;
  const canonicalProfile =
    legacyMigration !== null && Object.hasOwn(profiles, legacyMigration.canonicalKey)
      ? profiles[legacyMigration.canonicalKey]
      : undefined;
  const snapshotVersion = (
    primary: CollaborationModelProfile | undefined,
    canonical: CollaborationModelProfile | undefined,
  ) =>
    legacyMigration !== null
      ? `${serializeProfile(primary)}|${serializeProfile(canonical)}`
      : serializeProfile(primary);
  const [draft, setDraft] = useState<ProfileDraft>(() => draftFromProfile(currentProfile));
  const [baseVersion, setBaseVersion] = useState(() =>
    snapshotVersion(currentProfile, canonicalProfile),
  );
  const [acknowledgedVersion, setAcknowledgedVersion] = useState<string | null>(null);
  const [legacyOverwriteConfirmed, setLegacyOverwriteConfirmed] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [keyMode, setKeyMode] = useState(() => {
    if (session.kind === "edit") return "";
    if (session.initialSlug !== undefined) return session.initialSlug;
    return (
      catalogModels.find((model) => !Object.hasOwn(profiles, model.slug))?.slug ?? CUSTOM_KEY_MODE
    );
  });
  const [customKey, setCustomKey] = useState("");
  const [scope, setScope] = useState(() =>
    session.kind === "add" && session.initialInstanceId !== undefined
      ? session.initialInstanceId
      : GLOBAL_SCOPE,
  );
  const [strengthInput, setStrengthInput] = useState("");
  const [avoidInput, setAvoidInput] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const tierLabels = {
    frontier: gt`Frontier`,
    balanced: gt`Balanced`,
    fast: gt`Fast`,
  } satisfies Record<CollaborationModelProfileTier, string>;
  const costTierLabels = {
    high: gt`High`,
    medium: gt`Medium`,
    low: gt`Low`,
    payg: gt`Pay as you go`,
  } satisfies Record<CollaborationModelProfileCostTier, string>;
  const slotLabels = {
    light: gt({ context: "task size" })`Light`,
    standard: gt`Standard`,
    heavy: gt`Heavy`,
  } satisfies Record<EffortSlot, string>;
  const effortAccessibilityLabels = {
    light: gt`Light task effort`,
    standard: gt`Standard task effort`,
    heavy: gt`Heavy task effort`,
  } satisfies Record<EffortSlot, string>;
  const selectedCatalogModel =
    session.kind === "add" && keyMode !== CUSTOM_KEY_MODE
      ? catalogModels.find((model) => model.slug === keyMode)
      : undefined;
  const legacyCollision =
    legacyMigration !== null && Object.hasOwn(profiles, legacyMigration.canonicalKey);
  const legacyOverwritePending = legacyCollision && !legacyOverwriteConfirmed;
  const currentVersion = snapshotVersion(currentProfile, canonicalProfile);
  const hasExternalChange =
    session.kind === "edit" &&
    !isSaving &&
    currentVersion !== baseVersion &&
    acknowledgedVersion !== currentVersion;
  const resolvedKey =
    session.kind === "edit"
      ? (legacyMigration?.canonicalKey ?? session.key)
      : selectedCatalogModel !== undefined
        ? scope !== GLOBAL_SCOPE &&
          selectedCatalogModel.providers.some((provider) => provider.entry.instanceId === scope)
          ? `${scope}:${selectedCatalogModel.slug}`
          : selectedCatalogModel.slug
        : customKey.trim();
  const targetLocked =
    !canWrite ||
    (resolvedKey.length > 0 && isKeyManagedLocked(resolvedKey)) ||
    (legacyMigration !== null && isKeyManagedLocked(legacyMigration.legacyKey));
  const controlsDisabled = targetLocked || isSaving;
  const scopeOptions =
    selectedCatalogModel === undefined
      ? []
      : [
          { value: GLOBAL_SCOPE, label: gt`All providers (shared default)` },
          ...selectedCatalogModel.providers.map((provider) => ({
            value: provider.entry.instanceId as string,
            label: provider.entry.displayName,
          })),
        ];
  const effortModels =
    session.kind === "edit"
      ? modelsForProfileKey(session.key, entries, catalogModels)
      : selectedCatalogModel === undefined
        ? []
        : selectedCatalogModel.providers
            .filter((provider) => scope === GLOBAL_SCOPE || provider.entry.instanceId === scope)
            .map((provider) => provider.model);
  const effortOptions = findReasoningEffortOptions(effortModels);
  let keyProblem: string | null = null;
  if (resolvedKey.length === 0) {
    keyProblem = gt`Enter a profile key.`;
  } else if (resolvedKey.length > MAX_PROFILE_KEY_LENGTH) {
    keyProblem = gt`Profile keys can be at most ${{ max: MAX_PROFILE_KEY_LENGTH }} characters.`;
  } else if (RESERVED_PROFILE_KEYS.has(resolvedKey)) {
    keyProblem = gt`That profile key is reserved.`;
  } else if (session.kind === "add" && Object.hasOwn(profiles, resolvedKey)) {
    keyProblem = gt`A profile with this key already exists.`;
  }
  const trimmedStrength = strengthInput.trim();
  const canAddStrength =
    trimmedStrength.length > 0 &&
    trimmedStrength.length <= MAX_TAG_LENGTH &&
    draft.strengths.length < MAX_STRENGTHS &&
    !draft.strengths.includes(trimmedStrength);
  const trimmedAvoid = avoidInput.trim();
  const canAddAvoid =
    trimmedAvoid.length > 0 &&
    trimmedAvoid.length <= MAX_TAG_LENGTH &&
    draft.avoidFor.length < MAX_AVOID_FOR &&
    !draft.avoidFor.includes(trimmedAvoid);

  const updateDraft = (patch: Partial<ProfileDraft>) => {
    if (controlsDisabled) return;
    setDraft((current) => ({ ...current, ...patch }));
  };
  const addStrength = (raw: string) => {
    if (controlsDisabled) return;
    const value = raw.trim();
    if (
      value.length === 0 ||
      value.length > MAX_TAG_LENGTH ||
      draft.strengths.length >= MAX_STRENGTHS ||
      draft.strengths.includes(value)
    ) {
      return;
    }
    updateDraft({ strengths: [...draft.strengths, value] });
    setStrengthInput("");
  };
  const removeStrength = (tag: string) => {
    updateDraft({ strengths: draft.strengths.filter((candidate) => candidate !== tag) });
  };
  const addAvoid = (raw: string) => {
    if (controlsDisabled) return;
    const value = raw.trim();
    if (
      value.length === 0 ||
      value.length > MAX_TAG_LENGTH ||
      draft.avoidFor.length >= MAX_AVOID_FOR ||
      draft.avoidFor.includes(value)
    ) {
      return;
    }
    updateDraft({ avoidFor: [...draft.avoidFor, value] });
    setAvoidInput("");
  };
  const removeAvoid = (tag: string) => {
    updateDraft({ avoidFor: draft.avoidFor.filter((candidate) => candidate !== tag) });
  };
  const toggleAvoidPreset = (tag: string) => {
    if (draft.avoidFor.includes(tag)) {
      removeAvoid(tag);
    } else if (draft.avoidFor.length < MAX_AVOID_FOR) {
      updateDraft({ avoidFor: [...draft.avoidFor, tag] });
    }
  };
  const customAvoidTags = draft.avoidFor.filter((tag) => !AVOID_FOR_PRESET_SET.has(tag));
  const reloadLatest = () => {
    if (controlsDisabled) return;
    setDraft(draftFromProfile(currentProfile));
    setStrengthInput("");
    setAvoidInput("");
    setBaseVersion(currentVersion);
    setAcknowledgedVersion(null);
    setLegacyOverwriteConfirmed(false);
  };
  const overwriteLatest = () => {
    if (controlsDisabled) return;
    setAcknowledgedVersion(currentVersion);
  };

  const save = () => {
    if (
      targetLocked ||
      isSaving ||
      keyProblem !== null ||
      legacyOverwritePending ||
      hasExternalChange
    ) {
      return;
    }
    const strengths = draft.strengths.map((tag) => tag.trim()).filter((tag) => tag.length > 0);
    const avoidFor = draft.avoidFor.map((tag) => tag.trim()).filter((tag) => tag.length > 0);
    const recommendedEffort: {
      light?: string;
      standard?: string;
      heavy?: string;
    } = {};
    for (const slot of EFFORT_SLOTS) {
      const value = draft.effort[slot].trim();
      if (value.length > 0) recommendedEffort[slot] = value;
    }
    const note = draft.note.trim();
    const profile: CollaborationModelProfile = {
      tier: draft.tier,
      costTier: draft.costTier,
      strengths,
      ...(avoidFor.length > 0 ? { avoidFor } : {}),
      ...(Object.keys(recommendedEffort).length > 0 ? { recommendedEffort } : {}),
      ...(note.length > 0 ? { note } : {}),
      updatedAt: new Date().toISOString(),
    };
    const patch: ModelProfilePatch =
      legacyMigration !== null
        ? { [legacyMigration.canonicalKey]: profile, [legacyMigration.legacyKey]: null }
        : { [resolvedKey]: profile };
    setIsSaving(true);
    onSave(patch, {
      onSaved: () => {
        setIsSaving(false);
        onClose();
      },
      onFailed: () => setIsSaving(false),
    });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {session.kind === "edit" ? <T>Edit model profile</T> : <T>Add model profile</T>}
        </DialogTitle>
        <DialogDescription>
          <T>
            Advisory hints for coordinator routing. Run /sync-model-profiles in chat to update
            profiles from the last 90 days of local runs.
          </T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <form
          id={formId}
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          {session.kind === "edit" ? (
            <div className="grid gap-1.5">
              <Label>
                <T>Profile key</T>
              </Label>
              <p className="rounded-lg border border-border/60 bg-muted/40 px-2.5 py-1.5 font-mono text-xs break-all">
                {session.key}
              </p>
              {legacyMigration !== null ? (
                <div className="grid gap-2 rounded-lg border border-warning/40 bg-warning/10 px-2.5 py-2 text-xs">
                  <p>
                    <T>
                      This legacy double-colon key will be migrated to the canonical override key
                      when you save:
                    </T>
                  </p>
                  <p className="font-mono break-all">{legacyMigration.canonicalKey}</p>
                  {legacyCollision ? (
                    <>
                      <p role="alert" className="text-warning-foreground">
                        {gt`A profile already exists for ${{ key: legacyMigration.canonicalKey }}. Saving will overwrite it and remove the legacy key.`}
                      </p>
                      <label className="flex items-start gap-2 text-foreground">
                        <Checkbox
                          checked={legacyOverwriteConfirmed}
                          disabled={controlsDisabled}
                          onCheckedChange={(checked) => {
                            if (!canWrite) return;
                            setLegacyOverwriteConfirmed(checked);
                          }}
                        />
                        <span>
                          {gt`Overwrite the existing ${{ key: legacyMigration.canonicalKey }} profile`}
                        </span>
                      </label>
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="grid gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor={modelSelectId}>
                  <T>Model</T>
                </Label>
                <Select
                  value={keyMode}
                  disabled={!canWrite || isSaving}
                  onValueChange={(next) => {
                    if (next === null || !canWrite || isSaving) return;
                    setKeyMode(next);
                    setScope(GLOBAL_SCOPE);
                  }}
                >
                  <SelectTrigger id={modelSelectId} size="sm" aria-label={gt`Model`}>
                    <SelectValue>
                      {keyMode === CUSTOM_KEY_MODE ? (
                        <T>Custom key</T>
                      ) : selectedCatalogModel !== undefined ? (
                        selectedCatalogModel.name
                      ) : (
                        ""
                      )}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup alignItemWithTrigger={false}>
                    {catalogModels.map((model) => (
                      <SelectItem key={model.slug} value={model.slug}>
                        {model.name} · {providerSummary(model.providers)}
                      </SelectItem>
                    ))}
                    <SelectItem value={CUSTOM_KEY_MODE}>
                      <T>Custom key</T>
                    </SelectItem>
                  </SelectPopup>
                </Select>
              </div>
              {selectedCatalogModel !== undefined ? (
                <div className="grid gap-1.5">
                  <Label htmlFor={scopeSelectId}>
                    <T>Applies to</T>
                  </Label>
                  <Select
                    value={scope}
                    disabled={!canWrite || isSaving}
                    onValueChange={(next) => {
                      if (next !== null && canWrite && !isSaving) setScope(next);
                    }}
                  >
                    <SelectTrigger id={scopeSelectId} size="sm" aria-label={gt`Applies to`}>
                      <SelectValue>
                        {scopeOptions.find((option) => option.value === scope)?.label ??
                          scopeOptions[0]?.label}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup alignItemWithTrigger={false}>
                      {scopeOptions.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    <T>Saved as</T> <span className="font-mono break-all">{resolvedKey}</span>
                  </p>
                </div>
              ) : (
                <div className="grid gap-1.5">
                  <Label htmlFor={keyInputId}>
                    <T>Profile key</T>
                  </Label>
                  <Input
                    id={keyInputId}
                    aria-label={gt`Profile key`}
                    value={customKey}
                    maxLength={MAX_PROFILE_KEY_LENGTH}
                    disabled={!canWrite || isSaving}
                    placeholder={gt`gpt-6.3-astra or codex:gpt-6.3-astra`}
                    onChange={(event) => {
                      if (canWrite && !isSaving) setCustomKey(event.target.value);
                    }}
                  />
                  <p className="text-xs text-muted-foreground">
                    <T>
                      Use the model slug to share a profile across providers, or instanceId:model to
                      override one provider.
                    </T>
                  </p>
                </div>
              )}
              {keyProblem !== null ? (
                <p role="alert" className="text-xs text-destructive-foreground">
                  {keyProblem}
                </p>
              ) : null}
            </div>
          )}
          {hasExternalChange ? (
            <div
              role="alert"
              className="grid gap-2 rounded-lg border border-warning/40 bg-warning/10 px-2.5 py-2 text-xs"
            >
              <p>
                <T>
                  This profile changed elsewhere while you were editing, for example after a model
                  profile sync.
                </T>
              </p>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={controlsDisabled}
                  onClick={reloadLatest}
                >
                  <T>Reload latest</T>
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={controlsDisabled}
                  onClick={overwriteLatest}
                >
                  <T>Overwrite anyway</T>
                </Button>
              </div>
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor={tierSelectId}>
                <T>Capability tier</T>
              </Label>
              <Select
                value={draft.tier}
                disabled={controlsDisabled}
                onValueChange={(next) => {
                  if (next !== null) updateDraft({ tier: next });
                }}
              >
                <SelectTrigger id={tierSelectId} size="sm" aria-label={gt`Capability tier`}>
                  <SelectValue>{tierLabels[draft.tier]}</SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {CollaborationModelProfileTier.literals.map((tier) => (
                    <SelectItem key={tier} value={tier}>
                      {tierLabels[tier]}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={costTierSelectId}>
                <T>Cost tier</T>
              </Label>
              <Select
                value={draft.costTier}
                disabled={controlsDisabled}
                onValueChange={(next) => {
                  if (next !== null) updateDraft({ costTier: next });
                }}
              >
                <SelectTrigger id={costTierSelectId} size="sm" aria-label={gt`Cost tier`}>
                  <SelectValue>{costTierLabels[draft.costTier]}</SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {CollaborationModelProfileCostTier.literals.map((costTier) => (
                    <SelectItem key={costTier} value={costTier}>
                      {costTierLabels[costTier]}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          </div>
          <div className="grid gap-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <Label htmlFor={noteInputId}>
                <T>Note</T>
              </Label>
              <span className="text-xs text-muted-foreground">
                {draft.note.length}/{MAX_NOTE_LENGTH}
              </span>
            </div>
            <Input
              id={noteInputId}
              aria-label={gt`Note`}
              value={draft.note}
              maxLength={MAX_NOTE_LENGTH}
              disabled={controlsDisabled}
              onChange={(event) => updateDraft({ note: event.target.value })}
            />
          </div>
          <div className="grid gap-3">
            <CollapsibleSectionHeader
              expanded={advancedOpen}
              onClick={() => setAdvancedOpen((open) => !open)}
            >
              <T>Advanced</T>
            </CollapsibleSectionHeader>
            {advancedOpen ? (
              <div className="grid gap-4 rounded-lg border border-border/60 p-3">
                <div className="grid gap-2">
                  <div className="grid gap-0.5">
                    <Label>
                      <T>Recommended effort</T>
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      <T>Suggested reasoning effort for light, standard, and heavy tasks.</T>
                    </p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {EFFORT_SLOTS.map((slot) => {
                      const value = draft.effort[slot];
                      const options =
                        value.length > 0 && !effortOptions.some((option) => option.id === value)
                          ? [...effortOptions, { id: value, label: value }]
                          : effortOptions;
                      return (
                        <div key={slot} className="grid gap-1.5">
                          <Label htmlFor={`${formId}-effort-${slot}`}>{slotLabels[slot]}</Label>
                          {effortOptions.length > 0 ? (
                            <Select
                              value={value.length === 0 ? EFFORT_UNSET : value}
                              disabled={controlsDisabled}
                              onValueChange={(next) => {
                                if (next === null) return;
                                updateDraft({
                                  effort: {
                                    ...draft.effort,
                                    [slot]: next === EFFORT_UNSET ? "" : next,
                                  },
                                });
                              }}
                            >
                              <SelectTrigger
                                id={`${formId}-effort-${slot}`}
                                size="sm"
                                aria-label={effortAccessibilityLabels[slot]}
                              >
                                <SelectValue>
                                  {value.length === 0 ? (
                                    <T>Not set</T>
                                  ) : (
                                    (options.find((option) => option.id === value)?.label ?? value)
                                  )}
                                </SelectValue>
                              </SelectTrigger>
                              <SelectPopup alignItemWithTrigger={false}>
                                <SelectItem value={EFFORT_UNSET}>
                                  <T>Not set</T>
                                </SelectItem>
                                {options.map((option) => (
                                  <SelectItem key={option.id} value={option.id}>
                                    {option.label}
                                  </SelectItem>
                                ))}
                              </SelectPopup>
                            </Select>
                          ) : (
                            <Input
                              id={`${formId}-effort-${slot}`}
                              aria-label={effortAccessibilityLabels[slot]}
                              value={value}
                              maxLength={MAX_EFFORT_LENGTH}
                              disabled={controlsDisabled}
                              placeholder={gt`low`}
                              onChange={(event) =>
                                updateDraft({
                                  effort: { ...draft.effort, [slot]: event.target.value },
                                })
                              }
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div className="grid gap-1.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <Label htmlFor={strengthInputId}>
                      <T>Strengths</T>
                    </Label>
                    <span className="text-xs text-muted-foreground">
                      {draft.strengths.length}/{MAX_STRENGTHS}
                    </span>
                  </div>
                  {draft.strengths.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {draft.strengths.map((tag) => (
                        <Button
                          key={tag}
                          size="micro"
                          variant="secondary"
                          disabled={controlsDisabled}
                          aria-label={gt`Remove strength ${{ tag }}`}
                          onClick={() => removeStrength(tag)}
                        >
                          {tag}
                          <XIcon />
                        </Button>
                      ))}
                    </div>
                  ) : null}
                  <div className="flex gap-1.5">
                    <Input
                      id={strengthInputId}
                      aria-label={gt`New strength`}
                      value={strengthInput}
                      maxLength={MAX_TAG_LENGTH}
                      disabled={controlsDisabled || draft.strengths.length >= MAX_STRENGTHS}
                      placeholder={gt`e.g. architecture`}
                      onChange={(event) => {
                        if (!controlsDisabled) setStrengthInput(event.target.value);
                      }}
                      onKeyDown={(event) => {
                        if (
                          event.key === "Enter" &&
                          !event.nativeEvent.isComposing &&
                          event.keyCode !== 229
                        ) {
                          event.preventDefault();
                          addStrength(strengthInput);
                        }
                      }}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={controlsDisabled || !canAddStrength}
                      onClick={() => addStrength(strengthInput)}
                    >
                      <PlusIcon />
                      <T>Add strength</T>
                    </Button>
                  </div>
                </div>
                <div className="grid gap-1.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <Label htmlFor={avoidInputId}>
                      <T>Avoid for</T>
                    </Label>
                    <span className="text-xs text-muted-foreground">
                      {draft.avoidFor.length}/{MAX_AVOID_FOR}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {AVOID_FOR_PRESETS.map((preset) => {
                      const active = draft.avoidFor.includes(preset);
                      const atMax = draft.avoidFor.length >= MAX_AVOID_FOR;
                      return (
                        <Button
                          key={preset}
                          size="micro"
                          variant={active ? "secondary" : "outline"}
                          aria-pressed={active}
                          disabled={controlsDisabled || (!active && atMax)}
                          onClick={() => toggleAvoidPreset(preset)}
                        >
                          {preset}
                        </Button>
                      );
                    })}
                  </div>
                  {customAvoidTags.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {customAvoidTags.map((tag) => (
                        <Button
                          key={tag}
                          size="micro"
                          variant="secondary"
                          disabled={controlsDisabled}
                          aria-label={gt`Remove avoid-for tag ${{ tag }}`}
                          onClick={() => removeAvoid(tag)}
                        >
                          {tag}
                          <XIcon />
                        </Button>
                      ))}
                    </div>
                  ) : null}
                  <div className="flex gap-1.5">
                    <Input
                      id={avoidInputId}
                      aria-label={gt`New avoid-for tag`}
                      value={avoidInput}
                      maxLength={MAX_TAG_LENGTH}
                      disabled={controlsDisabled || draft.avoidFor.length >= MAX_AVOID_FOR}
                      placeholder={gt`e.g. planning`}
                      onChange={(event) => {
                        if (!controlsDisabled) setAvoidInput(event.target.value);
                      }}
                      onKeyDown={(event) => {
                        if (
                          event.key === "Enter" &&
                          !event.nativeEvent.isComposing &&
                          event.keyCode !== 229
                        ) {
                          event.preventDefault();
                          addAvoid(avoidInput);
                        }
                      }}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={controlsDisabled || !canAddAvoid}
                      onClick={() => addAvoid(avoidInput)}
                    >
                      <PlusIcon />
                      <T>Add tag</T>
                    </Button>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </form>
      </DialogPanel>
      <DialogFooter variant="bare">
        <Button variant="outline" onClick={onClose}>
          <T>Cancel</T>
        </Button>
        <Button
          type="submit"
          form={formId}
          disabled={
            controlsDisabled || keyProblem !== null || legacyOverwritePending || hasExternalChange
          }
        >
          <T>Save profile</T>
        </Button>
      </DialogFooter>
    </>
  );
}
