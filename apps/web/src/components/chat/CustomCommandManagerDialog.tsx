import {
  collectReservedSlashCommandNames,
  getSlashCommandSourceCopy,
} from "@t3tools/client-runtime/slash-command-presentation";
import {
  type CustomCommand,
  type CustomCommandParameter,
  type CustomCommandScopeKind,
  type CustomCommandWorkspaceScope,
  formatCustomCommandSignature,
  normalizeCustomCommandName,
  reorderCustomCommandParameters,
  syncCustomCommandParameters,
  validateCustomCommandDraft,
} from "@t3tools/client-runtime/state/composer-custom-commands";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProviderSlashCommand } from "@t3tools/contracts/server";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  FolderIcon,
  GripVerticalIcon,
  PencilIcon,
  PlusIcon,
  TerminalIcon,
  Trash2Icon,
  UserRoundIcon,
} from "lucide-react";
import { useState } from "react";

import {
  useComposerCustomCommandsStore,
  usePersonalCustomCommands,
  useWorkspaceCustomCommands,
} from "~/composerCustomCommandsStore";
import { cn } from "~/lib/utils";
import { Alert, AlertDescription } from "../ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";

export type CustomCommandManagerMode = "list" | "create";
type ScopeFilter = "all" | "project" | "personal";

interface CommandListRow {
  readonly command: CustomCommand;
  readonly overriddenByProject: boolean;
  readonly overridesPersonal: boolean;
  readonly conflictsWithProvider: boolean;
}

export function CustomCommandManagerDialog(props: {
  readonly open: boolean;
  readonly initialMode: CustomCommandManagerMode;
  readonly environmentId: EnvironmentId;
  readonly cwd: string | null;
  readonly projectName?: string | undefined;
  readonly providerSlashCommands: ReadonlyArray<ServerProviderSlashCommand>;
  readonly onOpenChange: (open: boolean) => void;
  readonly onInsertCommand?: ((command: CustomCommand) => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();

  const workspaceScope: CustomCommandWorkspaceScope | null = props.cwd
    ? { environmentId: props.environmentId, cwd: props.cwd }
    : null;
  const customCommandsState = useComposerCustomCommandsStore();
  const personalCommands = usePersonalCustomCommands();
  const projectCommands = useWorkspaceCustomCommands(workspaceScope);

  const [previousOpen, setPreviousOpen] = useState(props.open);
  const [view, setView] = useState<"list" | "form">(
    props.initialMode === "create" ? "form" : "list",
  );
  const [editingCommandId, setEditingCommandId] = useState<string | null>(null);
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [pendingDelete, setPendingDelete] = useState<CustomCommand | null>(null);
  const [formScope, setFormScope] = useState<CustomCommandScopeKind>("personal");
  const [formName, setFormName] = useState("");
  const [formDescription, setFormDescription] = useState("");
  const [formTemplate, setFormTemplate] = useState("");
  const [formParameters, setFormParameters] = useState<ReadonlyArray<CustomCommandParameter>>([]);
  const [showValidation, setShowValidation] = useState(false);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [rememberedParams, setRememberedParams] = useState<
    Readonly<Record<string, CustomCommandParameter>>
  >({});

  const resetForm = (nextScope: CustomCommandScopeKind = "personal") => {
    setEditingCommandId(null);
    setFormScope(nextScope);
    setFormName("");
    setFormDescription("");
    setFormTemplate("");
    setFormParameters([]);
    setShowValidation(false);
    setDraggedIndex(null);
    setDragOverIndex(null);
    setRememberedParams({});
  };

  if (props.open !== previousOpen) {
    setPreviousOpen(props.open);
    if (props.open) {
      setPendingDelete(null);
      setSearchQuery("");
      setScopeFilter("all");
      if (props.initialMode === "create") {
        resetForm("personal");
        setView("form");
      } else {
        setView("list");
      }
    }
  }

  const providerCommandNames = new Set(
    props.providerSlashCommands.map((command) => command.name.trim().toLowerCase()).filter(Boolean),
  );
  const reservedNames = collectReservedSlashCommandNames(props.providerSlashCommands);
  const projectNameSet = new Set(projectCommands.map((cmd) => cmd.name.toLowerCase()));
  const personalNameSet = new Set(personalCommands.map((cmd) => cmd.name.toLowerCase()));

  const allRows: CommandListRow[] = [
    ...[...projectCommands]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((command) => ({
        command,
        overriddenByProject: false,
        overridesPersonal: personalNameSet.has(command.name.toLowerCase()),
        conflictsWithProvider: reservedNames.has(command.name.toLowerCase()),
      })),
    ...[...personalCommands]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((command) => ({
        command,
        overriddenByProject: projectNameSet.has(command.name.toLowerCase()),
        overridesPersonal: false,
        conflictsWithProvider: reservedNames.has(command.name.toLowerCase()),
      })),
  ];

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const visibleRows = allRows.filter((row) => {
    if (scopeFilter === "project" && row.command.scope !== "project") return false;
    if (scopeFilter === "personal" && row.command.scope !== "personal") return false;
    if (!normalizedSearch) return true;
    return (
      row.command.name.toLowerCase().includes(normalizedSearch) ||
      row.command.description.toLowerCase().includes(normalizedSearch)
    );
  });

  const openCreateForm = (preferredScope?: CustomCommandScopeKind) => {
    const scope = preferredScope === "project" && workspaceScope !== null ? "project" : "personal";
    resetForm(scope);
    setView("form");
  };

  const openEditForm = (command: CustomCommand) => {
    setEditingCommandId(command.id);
    setFormScope(command.scope);
    setFormName(command.name);
    setFormDescription(command.description);
    setFormTemplate(command.template);
    const synced = syncCustomCommandParameters(command.template, command.parameters);
    setFormParameters(synced);
    setRememberedParams(Object.fromEntries(synced.map((param) => [param.name, param])));
    setShowValidation(false);
    setDraggedIndex(null);
    setDragOverIndex(null);
    setView("form");
  };

  const handleTemplateChange = (nextTemplate: string) => {
    setFormTemplate(nextTemplate);
    const mergedRemembered = new Map<string, CustomCommandParameter>(
      Object.entries(rememberedParams),
    );
    for (const param of formParameters) {
      mergedRemembered.set(param.name, param);
    }
    setRememberedParams(Object.fromEntries(mergedRemembered));
    const nextParams = syncCustomCommandParameters(nextTemplate, formParameters, mergedRemembered);
    setFormParameters(nextParams);
  };

  const updateParameter = (
    name: string,
    patch: Partial<Pick<CustomCommandParameter, "description" | "defaultValue" | "required">>,
  ) => {
    const nextParams = formParameters.map((param) =>
      param.name === name ? { ...param, ...patch } : param,
    );
    setFormParameters(nextParams);
    const updated = nextParams.find((param) => param.name === name);
    if (updated) {
      setRememberedParams((current) => ({ ...current, [updated.name]: updated }));
    }
  };

  const moveParameter = (fromIndex: number, toIndex: number) => {
    setFormParameters((current) => reorderCustomCommandParameters(current, fromIndex, toIndex));
  };

  const validation = validateCustomCommandDraft({
    rawName: formName,
    template: formTemplate,
    scope: formScope,
    editingId: editingCommandId,
    state: customCommandsState,
    workspaceScope,
    providerCommandNames,
    resolve: messages,
  });

  const handleSave = () => {
    setShowValidation(true);
    if (!validation.ok) return;
    useComposerCustomCommandsStore.getState().upsertCustomCommand(workspaceScope, {
      id: editingCommandId ?? undefined,
      name: validation.normalizedName,
      description: formDescription,
      template: formTemplate,
      parameters: formParameters,
      scope: formScope,
    });
    setView("list");
  };

  const handleConfirmDelete = () => {
    if (!pendingDelete) return;
    useComposerCustomCommandsStore
      .getState()
      .deleteCustomCommand(workspaceScope, pendingDelete.id, pendingDelete.scope);
    setPendingDelete(null);
  };

  const projectBadge = getSlashCommandSourceCopy("custom-project", messages).badge;
  const personalBadge = getSlashCommandSourceCopy("custom-personal", messages).badge;
  const previewName = normalizeCustomCommandName(formName) || "command";
  const signaturePreview = formatCustomCommandSignature({
    name: previewName,
    parameters: formParameters,
  });

  return (
    <>
      <Dialog open={props.open} onOpenChange={props.onOpenChange}>
        <DialogPopup className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {view === "list" ? (
                <T>Custom commands</T>
              ) : editingCommandId ? (
                <T>Edit custom command</T>
              ) : (
                <T>New custom command</T>
              )}
            </DialogTitle>
            <DialogDescription>
              {view === "list" ? (
                <T>
                  Reusable local prompt templates available across providers. Type / followed by an
                  English command name to insert one.
                </T>
              ) : (
                <T>
                  Define a local / command with optional {"{{parameter}}"} placeholders. Commands
                  expand only when you send.
                </T>
              )}
            </DialogDescription>
          </DialogHeader>

          <DialogPanel>
            <div className="space-y-4">
              {view === "list" ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      value={searchQuery}
                      onChange={(event) => setSearchQuery(event.target.value)}
                      placeholder={gt`Filter custom commands...`}
                      aria-label={gt`Filter custom commands`}
                      className="min-w-44 flex-1"
                    />
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        size="xs"
                        variant={scopeFilter === "all" ? "secondary" : "ghost"}
                        onClick={() => setScopeFilter("all")}
                      >
                        <T>All</T>
                      </Button>
                      {workspaceScope ? (
                        <Button
                          type="button"
                          size="xs"
                          variant={scopeFilter === "project" ? "secondary" : "ghost"}
                          onClick={() => setScopeFilter("project")}
                        >
                          <T>Current project</T>
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        size="xs"
                        variant={scopeFilter === "personal" ? "secondary" : "ghost"}
                        onClick={() => setScopeFilter("personal")}
                      >
                        <T>Personal</T>
                      </Button>
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      variant="default"
                      onClick={() =>
                        openCreateForm(scopeFilter === "project" ? "project" : "personal")
                      }
                    >
                      <PlusIcon aria-hidden="true" />
                      <T>New command</T>
                    </Button>
                  </div>

                  {visibleRows.length === 0 ? (
                    <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border px-6 py-8 text-center">
                      <TerminalIcon aria-hidden="true" className="size-6 text-secondary-label" />
                      <p className="font-medium text-sm text-foreground">
                        {allRows.length === 0 ? (
                          <T>No custom commands yet</T>
                        ) : (
                          <T>No matching custom commands</T>
                        )}
                      </p>
                      <p className="max-w-md text-secondary-label text-xs">
                        <T>
                          Create reusable prompt shortcuts like /review or /progress with optional
                          parameters.
                        </T>
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          openCreateForm(scopeFilter === "project" ? "project" : "personal")
                        }
                      >
                        <PlusIcon aria-hidden="true" />
                        <T>Create custom command</T>
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {visibleRows.map((row) => (
                        <div
                          key={row.command.id}
                          data-custom-command-row={row.command.name}
                          className="flex flex-col gap-2 rounded-lg border border-border/70 bg-card/40 p-3"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono font-medium text-sm text-foreground">
                                  {formatCustomCommandSignature(row.command)}
                                </span>
                                <Badge variant="secondary">
                                  {row.command.scope === "project" ? (
                                    <>
                                      <FolderIcon aria-hidden="true" />
                                      {projectBadge}
                                    </>
                                  ) : (
                                    <>
                                      <UserRoundIcon aria-hidden="true" />
                                      {personalBadge}
                                    </>
                                  )}
                                </Badge>
                                {row.overridesPersonal ? (
                                  <Badge variant="outline">
                                    <T>Overrides personal</T>
                                  </Badge>
                                ) : null}
                                {row.overriddenByProject ? (
                                  <Badge variant="outline">
                                    <T>Overridden in this project</T>
                                  </Badge>
                                ) : null}
                                {row.conflictsWithProvider ? (
                                  <Badge variant="destructive">
                                    <T>Conflicts with native command</T>
                                  </Badge>
                                ) : null}
                              </div>
                              {row.command.description ? (
                                <p className="text-secondary-label text-xs">
                                  {row.command.description}
                                </p>
                              ) : null}
                              <p className="line-clamp-2 font-mono text-2xs text-secondary-label/80">
                                {row.command.template}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              {props.onInsertCommand &&
                              !row.conflictsWithProvider &&
                              !row.overriddenByProject ? (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="secondary"
                                  onClick={() => {
                                    props.onInsertCommand?.(row.command);
                                    props.onOpenChange(false);
                                  }}
                                >
                                  <T>Insert</T>
                                </Button>
                              ) : null}
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                aria-label={gt`Edit /${{ name: row.command.name }}`}
                                onClick={() => openEditForm(row.command)}
                              >
                                <PencilIcon aria-hidden="true" />
                                <T>Edit</T>
                              </Button>
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                aria-label={gt`Delete /${{ name: row.command.name }}`}
                                onClick={() => setPendingDelete(row.command)}
                              >
                                <Trash2Icon aria-hidden="true" />
                                <T>Delete</T>
                              </Button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <div className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="custom-command-name">
                        <T>Command name (English)</T>
                      </Label>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-sm text-secondary-label">/</span>
                        <Input
                          id="custom-command-name"
                          value={formName}
                          onChange={(event) => setFormName(event.target.value)}
                          placeholder="review"
                          aria-invalid={showValidation && validation.nameError !== null}
                        />
                      </div>
                      {showValidation && validation.nameError ? (
                        <p className="text-destructive text-xs">{validation.nameError}</p>
                      ) : validation.shadowsOtherScope ? (
                        <p className="text-secondary-label text-xs">
                          {formScope === "project" ? (
                            <T>
                              Overrides your personal /<Var>{validation.normalizedName}</Var> in
                              this project.
                            </T>
                          ) : (
                            <T>
                              A project command named /<Var>{validation.normalizedName}</Var> exists
                              and takes precedence in this project.
                            </T>
                          )}
                        </p>
                      ) : null}
                    </div>

                    <div className="space-y-1.5">
                      <Label>
                        <T>Scope</T>
                      </Label>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant={formScope === "personal" ? "secondary" : "outline"}
                          onClick={() => setFormScope("personal")}
                        >
                          <UserRoundIcon aria-hidden="true" />
                          <T>All projects</T>
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant={formScope === "project" ? "secondary" : "outline"}
                          disabled={workspaceScope === null}
                          onClick={() => setFormScope("project")}
                        >
                          <FolderIcon aria-hidden="true" />
                          {props.projectName ? (
                            <T>
                              Current project (<Var>{props.projectName}</Var>)
                            </T>
                          ) : (
                            <T>Current project</T>
                          )}
                        </Button>
                      </div>
                      {showValidation && validation.scopeError ? (
                        <p className="text-destructive text-xs">{validation.scopeError}</p>
                      ) : null}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="custom-command-description">
                      <T>Description</T>
                    </Label>
                    <Input
                      id="custom-command-description"
                      value={formDescription}
                      onChange={(event) => setFormDescription(event.target.value)}
                      placeholder={gt`Short summary shown in the / menu (optional)`}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="custom-command-template">
                      <T>Prompt template</T>
                    </Label>
                    <Textarea
                      id="custom-command-template"
                      rows={4}
                      value={formTemplate}
                      onChange={(event) => handleTemplateChange(event.target.value)}
                      placeholder={gt`Write the prompt to expand on send, using {{parameter}} for reusable inputs`}
                      aria-invalid={showValidation && validation.templateError !== null}
                    />
                    <p className="text-secondary-label text-xs">
                      <T>
                        Placeholders like {"{{target}}"} or {"{{审查对象}}"} are extracted
                        automatically in first-appearance order.
                      </T>
                    </p>
                    {showValidation && validation.templateError ? (
                      <p className="text-destructive text-xs">{validation.templateError}</p>
                    ) : null}
                  </div>

                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label>
                        <T>
                          Parameters (<Var>{formParameters.length}</Var>)
                        </T>
                      </Label>
                      <span className="font-mono text-2xs text-secondary-label">
                        {signaturePreview}
                      </span>
                    </div>

                    {formParameters.length === 0 ? (
                      <p className="rounded-md border border-border/60 px-3 py-2 text-secondary-label text-xs">
                        <T>
                          No parameters detected. Add {"{{name}}"} in the prompt template to
                          configure arguments.
                        </T>
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {formParameters.map((param, index) => (
                          <div
                            key={param.name}
                            data-custom-command-param={param.name}
                            draggable
                            onDragStart={(event) => {
                              setDraggedIndex(index);
                              event.dataTransfer.effectAllowed = "move";
                              event.dataTransfer.setData("text/plain", String(index));
                            }}
                            onDragOver={(event) => {
                              event.preventDefault();
                              if (dragOverIndex !== index) setDragOverIndex(index);
                            }}
                            onDrop={(event) => {
                              event.preventDefault();
                              const transferred = event.dataTransfer.getData("text/plain").trim();
                              const sourceIndex =
                                draggedIndex ??
                                (transferred.length > 0 ? Number(transferred) : NaN);
                              if (Number.isInteger(sourceIndex) && sourceIndex !== index) {
                                moveParameter(sourceIndex, index);
                              }
                              setDraggedIndex(null);
                              setDragOverIndex(null);
                            }}
                            onDragEnd={() => {
                              setDraggedIndex(null);
                              setDragOverIndex(null);
                            }}
                            className={cn(
                              "space-y-2 rounded-lg border border-border/70 p-2.5 transition-colors",
                              dragOverIndex === index &&
                                draggedIndex !== null &&
                                draggedIndex !== index &&
                                "border-primary bg-primary/5",
                            )}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5">
                                <GripVerticalIcon
                                  aria-hidden="true"
                                  className="size-3.5 cursor-grab text-secondary-label"
                                />
                                <span className="font-mono text-2xs text-secondary-label">
                                  #{index + 1}
                                </span>
                                <Badge variant="secondary">{`{{${param.name}}}`}</Badge>
                              </div>
                              <div className="flex items-center gap-2">
                                <label className="flex items-center gap-1.5 text-xs text-secondary-label">
                                  <Switch
                                    checked={param.required}
                                    onCheckedChange={(checked) =>
                                      updateParameter(param.name, { required: Boolean(checked) })
                                    }
                                    aria-label={gt`Required parameter ${{ name: param.name }}`}
                                  />
                                  <T>Required</T>
                                </label>
                                <div className="flex items-center gap-0.5">
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="ghost"
                                    disabled={index === 0}
                                    aria-label={gt`Move ${{ name: param.name }} up`}
                                    onClick={() => moveParameter(index, index - 1)}
                                  >
                                    <ArrowUpIcon aria-hidden="true" />
                                  </Button>
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="ghost"
                                    disabled={index === formParameters.length - 1}
                                    aria-label={gt`Move ${{ name: param.name }} down`}
                                    onClick={() => moveParameter(index, index + 1)}
                                  >
                                    <ArrowDownIcon aria-hidden="true" />
                                  </Button>
                                </div>
                              </div>
                            </div>
                            <div className="grid gap-2 sm:grid-cols-2">
                              <Input
                                value={param.description}
                                onChange={(event) =>
                                  updateParameter(param.name, { description: event.target.value })
                                }
                                placeholder={gt`Parameter description (optional)`}
                                aria-label={gt`Description for ${{ name: param.name }}`}
                              />
                              <Input
                                value={param.defaultValue}
                                onChange={(event) =>
                                  updateParameter(param.name, { defaultValue: event.target.value })
                                }
                                placeholder={gt`Default value (optional)`}
                                aria-label={gt`Default value for ${{ name: param.name }}`}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {showValidation && !validation.ok ? (
                    <Alert variant="error">
                      <AlertDescription>
                        {validation.nameError ?? validation.scopeError ?? validation.templateError}
                      </AlertDescription>
                    </Alert>
                  ) : null}
                </div>
              )}
            </div>
          </DialogPanel>

          <DialogFooter>
            {view === "list" ? (
              <DialogClose render={<Button type="button" variant="outline" />}>
                <T>Close</T>
              </DialogClose>
            ) : (
              <>
                <Button type="button" variant="outline" onClick={() => setView("list")}>
                  <T>Back</T>
                </Button>
                <Button type="button" variant="default" onClick={handleSave}>
                  {editingCommandId ? <T>Save changes</T> : <T>Create command</T>}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogPopup>
      </Dialog>

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>
                Delete /<Var>{pendingDelete?.name ?? ""}</Var>?
              </T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>This removes the custom command from your local configuration.</T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button type="button" variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button type="button" variant="destructive" onClick={handleConfirmDelete}>
              <T>Delete</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
