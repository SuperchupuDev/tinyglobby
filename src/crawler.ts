import { type ExcludePredicate, type FSLike, fdir } from 'fdir';
import picomatch, { type PicomatchOptions } from 'picomatch';
import processPatterns from './patterns.ts';
import type { Crawler, InternalOptions, InternalProps, RelativeMapper } from './types.ts';
import { BACKSLASHES, buildFormat, buildRelative, getPartialMatcher, log } from './utils.ts';

const DOT_PREFIXABLE_SEGMENT = /(?:^|\/)[.[({!+@\\]/;

function canFastPathGlobstar(patterns: readonly string[], dot?: boolean): boolean {
  const hasLeadingGlobstar = patterns.some(p => p === '**' || p.startsWith('**/'));
  if (!hasLeadingGlobstar) {
    return false;
  }
  return dot ? true : patterns.every(p => !DOT_PREFIXABLE_SEGMENT.test(p));
}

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
  const ignore = picomatch(processed.ignore, matchOptions);
  const format = buildFormat(cwd, root, absolute);

  const fastGlobstar =
    !debug &&
    cwd === root &&
    options.globstar !== false &&
    processed.ignore.length === 0 &&
    canFastPathGlobstar(processed.match, dot);

  let exclude: ExcludePredicate | undefined;
  if (fastGlobstar) {
    exclude = dot ? undefined : dirName => dirName[0] === '.';
  } else {
    const partialMatcher = getPartialMatcher(processed.match, matchOptions);
    const excludeFormatter = absolute ? format : buildFormat(cwd, root, true);
    const excludePredicate: ExcludePredicate = (_, p): boolean => {
      const relativePath = excludeFormatter(p, true);
      return (relativePath !== '.' && !partialMatcher(relativePath)) || ignore(relativePath);
    };
    exclude = debug
      ? (_, p) => {
          const skipped = excludePredicate(_, p);
          log(`${skipped ? 'skipped' : 'crawling'} ${p}`);
          return skipped;
        }
      : excludePredicate;
  }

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
            const matches = matcher(path) && !ignore(path);

            if (matches) {
              log(`matched ${path}`);
            }

            return matches;
          }
        : (p, isDirectory) => {
            const path = format(p, isDirectory);
            return matcher(path) && !ignore(path);
          }
    ],
    exclude,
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
