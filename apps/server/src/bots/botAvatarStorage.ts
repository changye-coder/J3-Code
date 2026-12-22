// oxlint-disable effecttsgo/node-builtin-import -- synchronous SHA-256 hashing keeps content-addressed avatar writes dependency-free across settings and memory services
import * as NodeCrypto from "node:crypto";

import { retryWindowsRenameLock } from "@t3tools/shared/atomicWrite";
import { isBotAvatarServerPath } from "@t3tools/shared/botAvatars";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import * as Schema from "effect/Schema";

export const BOT_AVATAR_MAX_BYTES = 49_152;
export const BOT_AVATAR_FILENAME_PATTERN = /^([a-f0-9]{64})\.(png|jpg|webp)$/;

export type BotAvatarImageExt = "png" | "jpg" | "webp";

export class BotAvatarStorageError extends Schema.TaggedError<BotAvatarStorageError>()(
  "BotAvatarStorageError",
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

const storageUnavailable = (cause?: unknown) =>
  new BotAvatarStorageError({ message: "Bot storage unavailable.", cause });

export function detectBotAvatarImageExt(bytes: Uint8Array): BotAvatarImageExt | undefined {
  const at = (offset: number, ...signature: number[]) =>
    signature.every((value, index) => bytes[offset + index] === value);
  if (bytes.length >= 24 && at(0, 137, 80, 78, 71, 13, 10, 26, 10) && at(12, 73, 72, 68, 82)) {
    return "png";
  }
  if (bytes.length >= 12 && at(0, 255, 216, 255) && at(bytes.length - 2, 255, 217)) {
    return "jpg";
  }
  if (bytes.length >= 20 && at(0, 82, 73, 70, 70) && at(8, 87, 69, 66, 80, 86, 80, 56)) {
    return "webp";
  }
  return undefined;
}

function decodeBotAvatarDataUrl(
  dataUrl: string,
): { readonly bytes: Uint8Array; readonly ext: BotAvatarImageExt } | { readonly error: string } {
  const commaIndex = dataUrl.indexOf(",");
  if (commaIndex <= 0) return { error: "Invalid avatar encoding." };
  const header = dataUrl.slice(0, commaIndex);
  const encoded = dataUrl.slice(commaIndex + 1);
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length === 0 || bytes.toString("base64") !== encoded) {
    return { error: "Invalid avatar encoding." };
  }
  if (bytes.length > BOT_AVATAR_MAX_BYTES) {
    return { error: "Invalid avatar size." };
  }
  const ext = detectBotAvatarImageExt(bytes);
  if (!ext || header !== `data:image/${ext === "jpg" ? "jpeg" : ext};base64`) {
    return { error: "Invalid Bot avatar image." };
  }
  return { bytes, ext };
}

function sha256Hex(bytes: Uint8Array): string {
  return NodeCrypto.createHash("sha256").update(bytes).digest("hex");
}

const checkNoSymlinkPath = Effect.fn("BotAvatarStorage.checkNoSymlinkPath")(function* (input: {
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly canonicalState: string;
  readonly parts: ReadonlyArray<string>;
}): Effect.fn.Return<string, BotAvatarStorageError> {
  const { fs, path, canonicalState, parts } = input;
  const root = path.resolve(canonicalState, "bots");
  let current = canonicalState;
  for (const part of ["bots", ...parts]) {
    current = path.resolve(current, part);
    if (current !== root && !current.startsWith(root + path.sep)) {
      return yield* new BotAvatarStorageError({ message: "Invalid Bot path." });
    }
    const link = yield* fs.readLink(current).pipe(
      Effect.catchIf(
        (error) =>
          error.reason._tag === "NotFound" ||
          (error.cause instanceof Error && "code" in error.cause && error.cause.code === "EINVAL"),
        () => Effect.succeed(null),
      ),
      Effect.mapError(storageUnavailable),
    );
    if (link !== null) {
      return yield* new BotAvatarStorageError({ message: "Bot storage cannot follow links." });
    }
  }
  return current;
});

/**
 * Persists a custom Bot avatar data URL as an immutable content-addressed file under
 * `<stateDir>/bots/avatars/<sha256>.<ext>` and returns `/api/bot-avatars/<sha256>.<ext>`.
 * Already-persisted server paths are returned as-is without disk I/O.
 */
export const persistBotAvatarSource = Effect.fn("BotAvatarStorage.persistBotAvatarSource")(
  function* (input: {
    readonly stateDir: string;
    readonly source: string;
    readonly fs: FileSystem.FileSystem;
    readonly path: Path.Path;
    readonly platform?: NodeJS.Platform | undefined;
    readonly withAvatarLock?: <A, E, R>(
      name: string,
      effect: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R>;
  }): Effect.fn.Return<string, BotAvatarStorageError> {
    const trimmed = input.source.trim();
    if (isBotAvatarServerPath(trimmed)) {
      return trimmed;
    }
    const decoded = decodeBotAvatarDataUrl(trimmed);
    if ("error" in decoded) {
      return yield* new BotAvatarStorageError({ message: decoded.error });
    }
    const digestHex = sha256Hex(decoded.bytes);
    const name = `${digestHex}.${decoded.ext}`;
    const canonicalState = yield* input.fs
      .realPath(input.stateDir)
      .pipe(Effect.orElseSucceed(() => input.path.resolve(input.stateDir)));
    const writeFile = Effect.scoped(
      Effect.gen(function* () {
        const target = yield* checkNoSymlinkPath({
          fs: input.fs,
          path: input.path,
          canonicalState,
          parts: ["avatars", name],
        });
        const alreadyExists = yield* input.fs
          .exists(target)
          .pipe(Effect.mapError(storageUnavailable));
        if (alreadyExists) {
          const existingValid = yield* input.fs.readFile(target).pipe(
            Effect.map(
              (existingBytes) =>
                existingBytes.length <= BOT_AVATAR_MAX_BYTES &&
                detectBotAvatarImageExt(existingBytes) === decoded.ext &&
                sha256Hex(existingBytes) === digestHex,
            ),
            Effect.orElseSucceed(() => false),
          );
          if (existingValid) return;
        }
        const directory = input.path.dirname(target);
        yield* input.fs
          .makeDirectory(directory, { recursive: true })
          .pipe(Effect.mapError(storageUnavailable));
        const temp = yield* input.fs
          .makeTempFileScoped({ directory })
          .pipe(Effect.mapError(storageUnavailable));
        yield* input.fs.writeFile(temp, decoded.bytes).pipe(Effect.mapError(storageUnavailable));
        const rename = input.fs.rename(temp, target);
        yield* (input.platform ? rename.pipe(retryWindowsRenameLock(input.platform)) : rename).pipe(
          Effect.mapError(storageUnavailable),
        );
      }),
    );
    yield* input.withAvatarLock ? input.withAvatarLock(name, writeFile) : writeFile;
    return `/api/bot-avatars/${name}`;
  },
);
