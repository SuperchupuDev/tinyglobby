import { isAbsolute, posix } from 'node:path';
import type { InternalOptions, InternalProps, ProcessedPatterns } from './types.ts';
import { ensureNonDriveRelativePath, escapePath, isDynamicPattern, splitPattern } from './utils.ts';

const PARENT_DIRECTORY = /^(?:\.\.\/)*\.\.(?=\/|$)/;
const ESCAPING_BACKSLASHES = /\\(?=[()[\]{}!*+?@|])/g;

function normalizePattern(pattern: string, opts: InternalOptions, props: InternalProps, isIgnore: boolean) {
  const cwd = opts.cwd as string;
  let result: string = pattern;

  if (pattern[pattern.length - 1] === '/') {
    result = pattern.slice(0, -1);
  }
  // using a directory as entry should match all files inside it
  if (result[result.length - 1] !== '*' && opts.expandDirectories) {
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

  const results = [result];

  // A pattern rooted above cwd whose `**` can match cwd's own path, like
  // `../**/*.txt` or an absolute pattern converted to `../../dir/**/*.txt`,
  // also matches files inside cwd. Those files are formatted relative to
  // cwd (`file.txt`, `../file.txt`, ...), which the original pattern does
  // not match, so add a `**` variant for each level between the pattern's
  // root directory and cwd.
  const cwdParts = escapedCwd.split('/');
  const dirParts = [...cwdParts];
  const resultParts = splitPattern(result);
  let i = 0;
  for (; i < resultParts.length; i++) {
    const part = resultParts[i];
    if (part === '..') {
      dirParts.pop();
    } else if (part === '*') {
      // `*` can match the name of the next directory towards cwd
      if (dirParts.length >= cwdParts.length) {
        break;
      }
      dirParts.push(cwdParts[dirParts.length]);
    } else if (isDynamicPattern(part)) {
      break;
    } else {
      dirParts.push(part);
    }
  }

  const isAncestor = dirParts.length <= cwdParts.length && dirParts.every((part, index) => part === cwdParts[index]);
  if (isAncestor && resultParts[i] === '**') {
    const rest = resultParts.slice(i + 1).join('/');
    const levels = cwdParts.length - dirParts.length;
    for (let level = 0; level <= levels; level++) {
      const variant = `${'../'.repeat(level)}**${rest ? `/${rest}` : ''}`;
      if (!results.includes(variant)) {
        results.push(variant);
      }
    }
    if (levels > 0 && !rest && !results.includes('.')) {
      // cwd itself is matched by the ancestor's `**`
      results.push('.');
    }
  }

  return results;
}

export default function processPatterns(
  options: InternalOptions,
  patterns: readonly string[],
  props: InternalProps
): ProcessedPatterns {
  const matchPatterns: string[] = [];
  const ignorePatterns: string[] = [];
  const unignorePatterns: string[] = [];

  for (const pattern of options.ignore) {
    if (!pattern) {
      continue;
    }
    if (pattern[0] !== '!' || pattern[1] === '(') {
      ignorePatterns.push(...normalizePattern(pattern, options, props, true));
    } else {
      // negated ignore patterns re-include paths that would otherwise be ignored
      unignorePatterns.push(...normalizePattern(pattern.slice(1), options, props, true));
    }
  }

  for (const pattern of patterns) {
    if (!pattern) {
      continue;
    }
    if (pattern[0] !== '!' || pattern[1] === '(') {
      matchPatterns.push(...normalizePattern(pattern, options, props, false));
    } else if (pattern[1] !== '!' || pattern[2] === '(') {
      ignorePatterns.push(...normalizePattern(pattern.slice(1), options, props, true));
    } else {
      unignorePatterns.push(...normalizePattern(pattern.slice(2), options, props, true));
    }
  }

  return { match: matchPatterns, ignore: ignorePatterns, unignore: unignorePatterns };
}
