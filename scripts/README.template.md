# Go Types

**Check JavaScript value types, test item types in arrays, sets and maps, and convert values.**

[![Source line coverage](https://img.shields.io/badge/coverage-100%25-brightgreen.svg)](#development)
[![Documentation](https://img.shields.io/badge/docs-{{DOCS_COVERAGE}}%25-brightgreen.svg)](docs/API.md)

- **Version:** [{{VERSION}}](CHANGELOG.md)
- **Licence:** [MIT](LICENSE.md)

Check value types at runtime, including primitives, plain objects and built-in collections. Test array and set items by type name or predicate, and check map keys and values separately. Convert numeric strings to numbers, parse JSON and build plain objects from entries.

No runtime dependencies. TypeScript declarations included.

**[View full API documentation](docs/API.md)**

## Contents

{{TOC}}

## Installation

Using npm:

```sh
npm install go-types
```

Using Yarn:

```sh
yarn add go-types
```

### Runtime support

<!-- prettier-ignore -->
| Environment | Requirement |
| --- | --- |
| CommonJS | Node.js 8.0.0 or later, including public per-function entry points. |
| ES modules | Native default, named and per-function imports work without flags on Node.js 14.0.0 or later, or Node.js 12.x from 12.17.0. Compatible bundlers can also use the ES module entries. |
| Browser | Requires ES2020 capabilities and the standard built-ins listed in the [runtime guide](docs/runtime.md). |

- **Optional features.** [`toBigInt`](docs/API.md#tobigintvalue) requires native BigInt support, available in Node.js 10.4.0 or later. It throws `TypeError` without BigInt, including on Node.js 8. Other functions still work. Browser DOM checks return `false` when their corresponding constructors are absent.
- **Examples.** Examples using bigint literals, BigInt typed arrays or async generators require those native features.
- **Polyfills.** The package installs no global polyfills.

See [Development](#development) for contributor requirements.

## Usage

### ES modules

<!-- prettier-ignore -->
```javascript
import { isArray, isArrayOf, toNumber } from 'go-types';

isArray([]);                     // => true
isArrayOf([1, 2, 3], 'number');  // => true
toNumber('12.5');                // => 12.5
```

A default namespace import is also supported: `import Types from 'go-types'`.

### CommonJS

<!-- prettier-ignore -->
```javascript
const { isArray, isArrayOf, toNumber } = require('go-types');

isArray([]);                     // => true
isArrayOf([1, 2, 3], 'number');  // => true
toNumber('12.5');                // => 12.5
```

### Function subpaths

Each function subpath supports default and named ES module imports:

<!-- prettier-ignore -->
```javascript
import isArray from 'go-types/isArray';
import { toNumber } from 'go-types/toNumber';

isArray([]);                   // => true
toNumber('42');                // => 42
```

For CommonJS:

<!-- prettier-ignore -->
```javascript
const isArray = require('go-types/isArray');
const toNumber = require('go-types/toNumber');

isArray([]);                   // => true
toNumber('42');                // => 42
```

CommonJS subpaths return the function directly. Root and subpath imports refer to the same functions. See the API entries for [`isArray(value)`](docs/API.md#isarrayvalue) and [`toNumber(value?)`](docs/API.md#tonumbervalue) for parameters, return values and errors.

Function subpaths load the requested helper and its dependencies. Named root exports expose separate modules to bundlers; importing the default namespace requests the full API.

Conversion-directory imports such as `go-types/conversion/toNumber` and `go-types/src/conversion/toNumber.js` are also supported.

### Browser

- [Minified bundle](https://cdn.jsdelivr.net/npm/{{NAME}}@{{VERSION}}/dist/go-types.min.js)
- [Readable bundle](https://cdn.jsdelivr.net/npm/{{NAME}}@{{VERSION}}/dist/go-types.js)

Both bundles expose [`goTypes`](docs/API.md#api-summary) when loaded with a script tag.

<!-- prettier-ignore -->
```html
<script src="https://cdn.jsdelivr.net/npm/{{NAME}}@{{VERSION}}/dist/go-types.min.js"></script>
<script>
  const { isArray, isArrayOf, toNumber } = goTypes;

  isArray([]);                     // => true
  isArrayOf([1, 2, 3], 'number');  // => true
  toNumber('12.5');                // => 12.5
</script>
```

Both bundles support CommonJS and AMD loaders and include source maps and licence notices.

An exports-only UMD host receives the namespace as `exports.goTypes`.

**Native browser modules**

Serve the standalone `dist/go-types.mjs` file with `dist/` beside your HTML page.

<!-- prettier-ignore -->
```html
<script type="module">
  import { isArray } from './dist/go-types.mjs';

  console.log(isArray([]));        // => true
</script>
```

## Common tasks

<!-- prettier-ignore -->
| Task | API |
| --- | --- |
| [Check text and tags](#check-required-text-and-tags) | [`isString`](docs/API.md#isstringvalue), [`isArrayOf`](docs/API.md#isarrayofvalue-matcher), [`isEmpty`](docs/API.md#isemptyvalue), [`isBlank`](docs/API.md#isblankvalue) |
| [Normalise an item or array](#normalise-a-single-item-or-an-array) | [`ensureArray`](docs/API.md#ensurearrayvalue) |
| [Normalise items into a Set](#normalise-a-single-item-an-array-or-a-set) | [`ensureSet`](docs/API.md#ensuresetvalue) |
| [Create plain objects](#create-plain-objects) | [`toPlainObject`](docs/API.md#toplainobjectvalue) |
| [Parse JSON](#parse-json) | [`parseJson`](docs/API.md#parsejsonvalue-reviver) |
| [Serialise JSON](#serialise-json) | [`toJson`](docs/API.md#tojsonvalue-replacer-space) |
| [Box and unbox values](#box-and-unbox-values) | [`box`](docs/API.md#boxvalue), [`unbox`](docs/API.md#unboxvalue) |
| [Create a regular expression](#create-a-regular-expression) | [`toRegExp`](docs/API.md#toregexpvalue-flags) |
| [Normalise values and promises](#normalise-values-and-promises) | [`toPromise`](docs/API.md#topromisevalue) |
| [Keep positive numbers from mixed input](#keep-positive-numbers-from-mixed-input) | [`isNumber`](docs/API.md#isnumbervalue), [`and`](https://github.com/fishgoldworks/go-fns/blob/master/docs/API.md#andfns) |
| [Convert a non-blank number field](#convert-a-non-blank-number-field) | [`isBlank`](docs/API.md#isblankvalue), [`toNumber`](docs/API.md#tonumbervalue) |

### Check required text and tags

Check the expected type before inspecting its contents. A non-empty array can still contain invalid items:

<!-- prettier-ignore -->
```javascript
import { isString, isArrayOf, isEmpty, isBlank } from 'go-types';

const hasText = value => isString(value) && !isBlank(value);
const hasTags = value => isArrayOf(value, hasText) && !isEmpty(value);

hasText('Release notes');        // => true
hasText('   ');                  // => false
hasText(42);                     // => false
hasTags(['urgent', 'review']);   // => true
hasTags([]);                     // => false
hasTags(['urgent', '   ']);      // => false
hasTags([null]);                 // => false
hasTags('urgent');               // => false
```

[`isArrayOf`](docs/API.md#isarrayofvalue-matcher) checks the array and every item; `!isEmpty` adds the requirement for at least one tag. Collection blankness is shallow: `isBlank(['   '])` is `false`. Use an element predicate to validate text inside a collection. See [empty and blank values](docs/API.md#empty-and-blank-values) for other type/content combinations and mixed-value filtering.

### Normalise a single item or an array

<!-- prettier-ignore -->
```javascript
import { ensureArray } from 'go-types';

ensureArray();                             // => []
ensureArray(undefined);                    // => [undefined]
ensureArray('hello');                      // => ['hello']
ensureArray(null);                         // => [null]

const selection = new Set([1, 2]);
ensureArray(selection)[0] === selection;   // => true

const items = [1, 2];
ensureArray(items) === items;              // => true
```

With no arguments, [`ensureArray()`](docs/API.md#ensurearrayvalue) creates an empty array. Arrays are returned unchanged; other supplied values, including `null` and `undefined`, become one item. Use [`toArray`](docs/API.md#toarrayvalue) to extract iterable, object or array-like contents into a new array.

### Normalise a single item, an array or a Set

Accept a single permission, a list of permissions or an existing Set. The result
supports the same membership checks for each input form.

<!-- prettier-ignore -->
```javascript
import { ensureSet } from 'go-types';

ensureSet('read').has('read');           // => true

const permissions = ensureSet(['read', 'write', 'read']);
permissions.size;                        // => 2
permissions.has('write');                // => true
ensureSet(permissions) === permissions;  // => true
```

Existing Sets are returned unchanged. Arrays supply members; other supplied values, including strings, Maps, `null` and `undefined`, become one member. Use [`toSet`](docs/API.md#tosetvalue) to extract other supported collection contents into a new Set. See [`ensureSet`](docs/API.md#ensuresetvalue) for native API requirements and iteration rules.

### Create plain objects

<!-- prettier-ignore -->
```javascript
import { toPlainObject } from 'go-types';

toPlainObject({ a: 1 });               // => ({ a: 1 })
toPlainObject(new Map([['a', 1]]));    // => ({ a: 1 })
toPlainObject([['a', 1], ['b', 2]]);   // => ({ a: 1, b: 2 })
```

Copying a plain object preserves nested references and includes only its own enumerable string and symbol properties. Strings, nullish input, boxed primitives and malformed entries throw. Use [`parseJson`](docs/API.md#parsejsonvalue-reviver) to parse JSON text. See [plain-object conversion](docs/conversions.md#plain-object-conversion) for the complete contract.

### Parse JSON

<!-- prettier-ignore -->
```javascript
import { parseJson } from 'go-types';

parseJson('{"a":1}');          // => ({ a: 1 })
parseJson('[1,2]');            // => [1, 2]
parseJson('false');            // => false
parseJson('null');             // => null
```

[`parseJson(value, reviver?)`](docs/API.md#parsejsonvalue-reviver) follows native `JSON.parse`, including revivers and parsing errors. Its TypeScript result is `unknown` until validated. See [JSON parsing](docs/conversions.md#json-parsing) for reviver order, optional source context and coercion rules.

### Serialise JSON

<!-- prettier-ignore -->
```javascript
import { toJson } from 'go-types';

toJson({ a: 1 });                // => '{"a":1}'
toJson('hello');                 // => '"hello"'
toJson({ a: 1, b: 2 }, ['a']);   // => '{"a":1}'
```

Native `JSON.stringify` rules apply: the result can be `undefined`, and cycles or unhandled bigints throw. See [JSON serialisation](docs/conversions.md#json-serialisation) for options, hooks and limitations.

### Box and unbox values

<!-- prettier-ignore -->
```javascript
import { box, unbox } from 'go-types';

box(3).valueOf();              // => 3
unbox(new Boolean(false));     // => false
box(null);                     // => null
```

Use [`box`](docs/API.md#boxvalue) to wrap a primitive for code that expects an object. Existing objects and nullish input are returned unchanged. [`unbox`](docs/API.md#unboxvalue) extracts a primitive from its wrapper without invoking custom conversion methods. See [boxing and unboxing](docs/conversions.md#boxing-and-unboxing) for identity and TypeScript details.

### Create a regular expression

<!-- prettier-ignore -->
```javascript
import { toRegExp } from 'go-types';

const pattern = toRegExp('a.b', 'i');

pattern.test('AxB');           // => true
pattern.test('Ax');            // => false
```

Use [`toRegExp`](docs/API.md#toregexpvalue-flags) when the pattern and flags come from strings. The pattern uses native regular expression syntax. Escape special characters yourself if you intend to match literal text.

### Normalise values and promises

Use the same formatter whether a count is already available or arrives in a promise.
The example awaits both labels in an async context.

<!-- prettier-ignore -->
```javascript
import { toPromise } from 'go-types';

const formatCount = value => toPromise(value).then(count => `${count} items`);

await formatCount(3);                    // => '3 items'
await formatCount(Promise.resolve(4));   // => '4 items'
```

Use [`toPromise`](docs/API.md#topromisevalue) when a caller may supply a plain value, a promise or a thenable and the next step expects a promise. It follows native `Promise.resolve` semantics. See [promise conversion](docs/conversions.md#promises) for identity and error handling.

### Keep positive numbers from mixed input

Install [go-fns](https://github.com/fishgoldworks/go-fns) alongside go-types to combine predicates.

```sh
npm install go-types go-fns
```

Check the value's type first, then compare the number with zero.

<!-- prettier-ignore -->
```javascript
import { isNumber } from 'go-types';
import { and } from 'go-fns';

const isPositiveNumber = and(isNumber, value => value > 0);
const values = [3, '2', -1, null];
values.filter(isPositiveNumber);   // => [3]
```

`and` runs the checks in order and stops at the first falsy result. See the [Go Functions API reference](https://github.com/fishgoldworks/go-fns/blob/master/docs/API.md#andfns) for its synchronous predicate contract.

### Convert a non-blank number field

Keep a blank field as entered and convert non-blank text to a number. Invalid
numeric text produces `NaN`.

<!-- prettier-ignore -->
```javascript
import { isBlank, toNumber } from 'go-types';

const readLimit = text => isBlank(text) ? text : toNumber(text);

readLimit('42');               // => 42
readLimit('');                 // => ''
```

## API summary

See the **[full API documentation](docs/API.md)** for parameters, return values, errors and examples.

{{API_SUMMARY}}

## Behaviour

### Checks and conversions

Type checks do not convert their inputs. Scalar conversions follow native coercion: [`toBoolean`](docs/API.md#tobooleanvalue) uses truthiness, [`toString`](docs/API.md#tostringvalue) is not JSON serialisation, and numeric/date results can lose precision or be invalid.

[`toArray`](docs/API.md#toarrayvalue) and [`toSet`](docs/API.md#tosetvalue) select synchronous iterable values, then values from own enumerable string and symbol properties, then supported non-plain array-like indices with strict numeric lengths. [`toMap`](docs/API.md#tomapvalue) copies object entries (including symbols) or consumes exact two-element array pairs with both own indices. Unsupported inputs throw; see the [conversion guide](docs/conversions.md).

### Collection matchers and empty inputs

[`isEmpty`](docs/API.md#isemptyvalue) and [`isBlank`](docs/API.md#isblankvalue) inspect [supported collections](docs/API.md#empty-and-blank-values) and reject unsized iterators and iterables without consuming them. Handle iteration explicitly when consumption is intended.

Collection checks accept a required native `typeof` name or predicate evaluated using JavaScript truthiness. For example, [`isArrayOf`](docs/API.md#isarrayofvalue-matcher) accepts primitive numbers with the matcher `'number'` and also accepts Number wrappers with [`isNumber`](docs/API.md#isnumbervalue). Use `value => value instanceof Account` for class instances. Empty collections pass valid checks. See [type specifications](docs/API.md#type-specifications) for callback and traversal rules.

### Errors and invalid inputs

Ordinary failed checks return `false`. Invalid matcher configurations and unsupported inputs can throw; callback, getter, proxy, coercion and iterator errors propagate. These checks are not schema validation or a security boundary.

## TypeScript

TypeScript declarations are included; no separate `@types` package is required.

Declarations cover root, per-function and bundle imports. Use native `typeof` for primitive narrowing. [`isNotNullish`](docs/API.md#isnotnullishvalue) also narrows filtered values. Native identity and collection-content checks return `boolean`. [`toDate()`](docs/API.md#todatevalue) returns `Date` without promising extra input properties.

Consumer declarations require TypeScript 4.5 or later with legacy CommonJS resolution. Node16 and NodeNext resolution require TypeScript 4.9 or later for native ES module bundle import validation. Bundler resolution requires TypeScript 5.0 or later.

The readable and minified CommonJS bundles provide a default import from native ES modules. `go-types/dist/go-types.mjs` provides both default and named imports. Default imports compiled to CommonJS require `esModuleInterop`. Node16 and NodeNext consumers use conditional exports.

Strict CommonJS consumers can target ES2017 with ES2017 libraries and `skipLibCheck: false`. Optional native features still depend on the host runtime.

<!-- prettier-ignore -->
```typescript
const value: unknown = 'hello';

if (typeof value === 'string') {
  value.toUpperCase();         // => 'HELLO'
}
```

See the [declaration details](docs/API.md#typescript) for the full contracts and the [tested compiler versions](https://github.com/fishgoldworks/go-types/blob/master/CONTRIBUTING.md#consumer-typescript-compatibility).

## Performance

Collection checks validate their matchers once per call and reuse them for the entries. Type-name strings use shared checks. Predicates run only for the entries the check reaches, with no result caching.

Use [function subpaths](#function-subpaths) to load the requested helper and its dependencies. Bundlers can omit unused named ES module exports. The default namespace exposes the full API.

Run `npm run benchmark` from the source checkout to measure current workloads. The [benchmark guide](https://github.com/fishgoldworks/go-types/blob/master/docs/performance.md) explains the measured operations, comparison methodology and limits.

## Migration

These steps apply when upgrading from 1.3.1 to 2.0.0 or later.

- Use Node.js 8.0.0 or later for CommonJS. See the [runtime guide](docs/runtime.md#supported-environments-and-verification) for other formats.
- Replace private deep imports with [public entry points](docs/migration.md#runtime-and-imports).
- Replace the browser global `Types` with `goTypes` and `exports.Types` with `exports.goTypes`. See [standalone browser bundle names](docs/migration.md#update-standalone-browser-bundle-names).
- Replace `isCyclic` with [`isCircular`](docs/API.md#iscircularvalue). The check now also follows Map keys and values and Set members.
- Replace `isFragment` with [`isDocumentFragment`](docs/API.md#isdocumentfragmentvalue).
- Replace `isThenable` with [`isPromiseLike`](docs/API.md#ispromiselikevalue), which checks for a callable `then` without reading `catch`.
- Replace `isTypeOf` with an [explicit type check](docs/migration.md#replace-istypeof-and-simplify-collection-matchers). Pass a valid type-name string or predicate to [`isArrayOf`](docs/API.md#isarrayofvalue-matcher) and [`isArrayLikeOf`](docs/API.md#isarraylikeofvalue-matcher).
- [Check non-emptiness separately](docs/migration.md#separate-collection-contents-from-non-emptiness). Empty arrays and array-like values pass valid matchers.
- Pass primitive non-negative safe integers as [array-like lengths](docs/API.md#isarraylikevalue).
- Handle unsized iterators explicitly before using [`isEmpty`](docs/API.md#isemptyvalue) or [`isBlank`](docs/API.md#isblankvalue). Both checks throw without consuming unsized inputs.
- Account for [`isPlainObject`](docs/API.md#isplainobjectvalue) accepting null-prototype dictionaries.
- Account for [`isNumeric`](docs/API.md#isnumericvalue) rejecting empty or whitespace-only strings.

See the [1.3.1 migration guide](docs/migration.md) for upgrade examples and details.

## Development

Use npm for development. Contributor tools require Node.js 22.16.0 or later within 22.x, or Node.js 24 or later. Node.js 24 is recommended. Contributor checks use TypeScript 5.8.3. See [Runtime support](#runtime-support) for consumer requirements.

```sh
npm ci
npm run docs
npm run build
npm test
```

Edit `scripts/README.template.md` for this overview, `scripts/API.template.md` for shared contracts, `scripts/readme.js` for the reference layout and `scripts/api.json` for function descriptions, notes and source examples. `npm run docs` regenerates `README.md`, `docs/API.md`, source comments and declaration tooltips. Run it before `npm run build`, which assembles the consumer package under `package/`, including browser bundles in `package/dist/`. Use `npm run test:docs` to check documentation freshness.

Run the standard verification gate.

```sh
npm run verify
```

`npm run verify` checks lint, formatting, generated documentation, source coverage, declarations, build recovery, package contents and installed consumers. `npm run verify:all` adds Chromium, Firefox and WebKit checks against the same archive, including the browser bundles and README example. Install the pinned browsers before running the full gate.

Run `npm run pack:package` to build and retain a local package archive.

The coverage badge measures executable source-line coverage. The documentation badge measures public API reference coverage. Neither badge guarantees correctness for every input.

See the [development guide](https://github.com/fishgoldworks/go-types/blob/master/CONTRIBUTING.md) for browser setup, exact-runtime selection, build recovery, local installation and release verification.

## Further reading

- [Full API documentation](docs/API.md) covers signatures, parameters, return values, errors and examples.
- [Changelog](CHANGELOG.md) records release changes and migration from version 1.
- [Development guide](https://github.com/fishgoldworks/go-types/blob/master/CONTRIBUTING.md) covers contributor setup, verification and releases.
- [Conversion guide](docs/conversions.md) explains coercion, identity, precision and conditional conversion.
- [Runtime guide](docs/runtime.md) describes supported features, native checks and declaration boundaries.
- [Testing guide](https://github.com/fishgoldworks/go-types/blob/master/docs/project-testing.md) explains the validation strategy and commands.

## Licence

Licensed under the [MIT licence](LICENSE.md).
