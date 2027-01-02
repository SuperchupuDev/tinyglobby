import { isAbsolute, posix } from 'node:path';
import type { InternalOptions, InternalProps, ProcessedPatterns } from './types.ts';
import { ensureNonDriveRelativePath, escapePath, isDynamicPattern, splitPattern } from './utils.ts';

const PARENT_DIRECTORY = /^(?:\.\.\/)*\.\.(?=\/|$)/;
const ESCAPING_BACKSLASHES = /\\(?=[()[\]{}!*+?@|])/g;

function normalizePattern(pattern: string, opts: InternalOptions, props: InternalProps, isIgnore: boolean) {
  const cwd = opts.cwd as string;
  let result: string = pattern;

  // A trailing slash on a dynamic pattern (e.g. `packages/*/`) restricts it
  // to directories, like fast-glob. Static patterns keep the existing
  // directory expansion behaviour (`a/` is the same as `a`).
  const directoryOnly = pattern[pattern.length - 1] === '/' && isDynamicPattern(pattern.slice(0, -1));
  if (pattern[pattern.length - 1] === '/') {
    result = pattern.slice(0, -1);
  }
  // using a directory as entry should match all files inside it
  if (!directoryOnly && result[result.length - 1] !== '*' && opts.expandDirectories) {
    result += '/**';
  }

  const escapedCwd = escapePath(cwd);
  result = isAbsolute(result.replace(ESCAPING_BACKSLASHES, ''))
    ? posix.relative(escapedCwd, result)
    : posix.normalize(result);

  const parentDir = PARENT_DIRECTORY.exec(result)?.[0];
  const parts = splitPattern(result);
  if (parentDir) {
    const n = (parentDir.length + 1) / 3;

    // normalize a pattern like `../foo/bar` to `bar` when cwd ends with `/foo`
    let i = 0;
    const cwdParts = escapedCwd.split('/');
    while (i < n && parts[i + n] === cwdParts[cwdParts.length + i - n]) {
      result = result.slice(0, (n - i - 1) * 3) + result.slice((n - i) * 3 + parts[i + n].length + 1) || '.';
      i++;
    }

    // move root `n` directories up
    const potentialRoot = posix.join(cwd, parentDir.slice(i * 3));
    // windows can make the potential root something like `../C:`, we don't want that
    if (potentialRoot[0] !== '.' && props.root.length > potentialRoot.length) {
      props.root = ensureNonDriveRelativePath(potentialRoot);
      props.depthOffset = -n + i;
    }
  }

  if (!isIgnore && props.depthOffset >= 0) {
    props.commonPath ??= parts;

    const newCommonPath: string[] = [];
    const length = Math.min(props.commonPath.length, parts.length);

    for (let i = 0; i < length; i++) {
      const part = parts[i];

      if (part === '**' && !parts[i + 1]) {
        newCommonPath.pop();
        break;
      }

      if (i === parts.length - 1 || part !== props.commonPath[i] || isDynamicPattern(part)) {
        break;
      }

      newCommonPath.push(part);
    }

    props.depthOffset = newCommonPath.length;
    props.commonPath = newCommonPath;

    props.root = ensureNonDriveRelativePath(newCommonPath.length > 0 ? posix.join(cwd, ...newCommonPath) : cwd);
  }

  return { pattern: result, directoryOnly };
}

export default function processPatterns(
  options: InternalOptions,
  patterns: readonly string[],
  props: InternalProps
): ProcessedPatterns {
  const matchPatterns: string[] = [];
  const matchFilePatterns: string[] = [];
  const ignorePatterns: string[] = [];
  const ignoreFilePatterns: string[] = [];
  const unignorePatterns: string[] = [];
  const unignoreFilePatterns: string[] = [];

  const push = (all: string[], files: string[], normalized: ReturnType<typeof normalizePattern>) => {
    all.push(normalized.pattern);
    if (!normalized.directoryOnly) {
      files.push(normalized.pattern);
    }
  };

  for (const pattern of options.ignore) {
    if (!pattern) {
      continue;
    }
    if (pattern[0] !== '!' || pattern[1] === '(') {
      push(ignorePatterns, ignoreFilePatterns, normalizePattern(pattern, options, props, true));
    } else {
      // negated ignore patterns re-include paths that would otherwise be ignored
      push(unignorePatterns, unignoreFilePatterns, normalizePattern(pattern.slice(1), options, props, true));
    }
  }

  for (const pattern of patterns) {
    if (!pattern) {
      continue;
    }
    if (pattern[0] !== '!' || pattern[1] === '(') {
      push(matchPatterns, matchFilePatterns, normalizePattern(pattern, options, props, false));
    } else if (pattern[1] !== '!' || pattern[2] === '(') {
      push(ignorePatterns, ignoreFilePatterns, normalizePattern(pattern.slice(1), options, props, true));
    } else {
      push(unignorePatterns, unignoreFilePatterns, normalizePattern(pattern.slice(2), options, props, true));
    }
  }

  return {
    match: matchPatterns,
    matchFiles: matchFilePatterns,
    ignore: ignorePatterns,
    ignoreFiles: ignoreFilePatterns,
    unignore: unignorePatterns,
    unignoreFiles: unignoreFilePatterns
  };
}
