import { type ExcludePredicate, type FSLike, fdir } from 'fdir';
import picomatch, { type PicomatchOptions } from 'picomatch';
import processPatterns from './patterns.ts';
import type { Crawler, InternalOptions, InternalProps, RelativeMapper } from './types.ts';
import { BACKSLASHES, buildFormat, buildRelative, getPartialMatcher, log } from './utils.ts';

export function buildCrawler(options: InternalOptions, patterns: readonly string[]): [Crawler, false | RelativeMapper] {
  const cwd = options.cwd as string;
  const props: InternalProps = { root: cwd, depthOffset: 0 };
  const processed = processPatterns(options, patterns, props);

  if (options.debug) {
    log('internal processing patterns:', processed);
  }

  const { absolute, caseSensitiveMatch, debug, dot, followSymbolicLinks, onlyDirectories } = options;
  const root = props.root.replace(BACKSLASHES, '');
  // For some of these options, false and undefined are two different states!
  const matchOptions = {
    dot,
    nobrace: options.braceExpansion === false,
    nocase: !caseSensitiveMatch,
    noextglob: options.extglob === false,
    noglobstar: options.globstar === false,
    posix: true
  } satisfies PicomatchOptions;

  const matcher = picomatch(processed.match, matchOptions);
  const fileMatcher = picomatch(processed.matchFiles, matchOptions);
  const partialMatcher = getPartialMatcher(processed.match, matchOptions);

  const buildIgnore = (ignorePatterns: string[], unignorePatterns: string[]) => {
    if (unignorePatterns.length === 0) {
      const ignore = picomatch(ignorePatterns, matchOptions);
      return { ignore, ignoreDirectory: ignore };
    }
    const baseIgnore = picomatch(
      ignorePatterns.flatMap(p => (p.endsWith('/**') ? [p] : [p, `${p}/**`])),
      matchOptions
    );
    const unignore = picomatch(unignorePatterns, matchOptions);
    const partialUnignore = getPartialMatcher(unignorePatterns, matchOptions);
    return {
      ignore: (p: string) => baseIgnore(p) && !unignore(p),
      ignoreDirectory: (p: string) => baseIgnore(p) && !partialUnignore(p)
    };
  };
  const { ignore, ignoreDirectory } = buildIgnore(processed.ignore, processed.unignore);
  const { ignore: ignoreFile } = buildIgnore(processed.ignoreFiles, processed.unignoreFiles);

  const format = buildFormat(cwd, root, absolute);
  const excludeFormatter = absolute ? format : buildFormat(cwd, root, true);

  const excludePredicate: ExcludePredicate = (_, p): boolean => {
    const relativePath = excludeFormatter(p, true);
    return (relativePath !== '.' && !partialMatcher(relativePath)) || ignoreDirectory(relativePath);
  };

  let maxDepth: number | undefined;
  if (options.deep !== undefined) {
    maxDepth = Math.round(options.deep - props.depthOffset);
  }

  const crawler = new fdir({
    // use relative paths in the matcher
    filters: [
      debug
        ? (p, isDirectory) => {
            const path = format(p, isDirectory);
            const matches = isDirectory ? matcher(path) && !ignore(path) : fileMatcher(path) && !ignoreFile(path);

            if (matches) {
              log(`matched ${path}`);
            }

            return matches;
          }
        : (p, isDirectory) => {
            const path = format(p, isDirectory);
            return isDirectory ? matcher(path) && !ignore(path) : fileMatcher(path) && !ignoreFile(path);
          }
    ],
    exclude: debug
      ? (_, p) => {
          const skipped = excludePredicate(_, p);
          log(`${skipped ? 'skipped' : 'crawling'} ${p}`);
          return skipped;
        }
      : excludePredicate,
    fs: options.fs as FSLike,
    pathSeparator: '/',
    relativePaths: !absolute,
    resolvePaths: absolute,
    includeBasePath: absolute,
    resolveSymlinks: followSymbolicLinks,
    excludeSymlinks: !followSymbolicLinks,
    excludeFiles: onlyDirectories,
    includeDirs: onlyDirectories || !options.onlyFiles,
    maxDepth,
    signal: options.signal
  }).crawl(root);

  if (options.debug) {
    log('internal properties:', { ...props, root });
  }

  return [crawler, cwd !== root && !absolute && buildRelative(cwd, root)];
}
// #endregion buildCrawler
