# Go Types API

[← Back to README](../README.md)

Full API documentation for [{{NAME}} {{VERSION}}](../CHANGELOG.md).

[Runtime support](runtime.md) · [Conversion guide](conversions.md)

## Contents

{{TOC}}

## API summary

All **{{COUNT}} public functions** are documented below. The summaries link to each function's parameters, return value, examples and behavioural notes.

Examples assume the named functions have been imported from `go-types`, unless an import is shown. DOM examples run in a web browser. `// =>` comments show expected results or exceptions.

Parameter tables describe accepted JavaScript values. `unknown` accepts any JavaScript value; `T` preserves the input type. `?` marks an optional argument; **—** means no explicit default is supplied. See [TypeScript](#typescript) for declaration and narrowing behaviour, and [Errors and side effects](#errors-and-side-effects) for shared error rules.

{{API_SUMMARY}}

{{DOCUMENTATION}}

## Behaviour

### Checks and conversions

Type checks do not convert values. For example, `isNumber('42')` returns `false`, while `toNumber('42')` returns `42`. Scalar conversions follow native coercion rules: they may invoke object hooks, lose numeric precision, underflow to zero, or return `NaN`, infinity or an invalid `Date`. [`toBoolean`](#tobooleanvalue) uses truthiness rather than parsing text, and [`toString`](#tostringvalue) does not perform JSON serialisation. Use [`parseJson`](#parsejsonvalue-reviver) to parse any JSON value with native `JSON.parse` semantics and an optional reviver; its result is `unknown` until validated. Use [`toJson`](#tojsonvalue-replacer-space) to serialise with native `JSON.stringify` semantics, including replacer/indentation options and a possible `undefined` result.

[`toArray`](#toarrayvalue) and [`toSet`](#tosetvalue) consume synchronous iterable values first, copy values from own enumerable string and symbol properties second, and read supported non-plain array-like indices third. Array-like lengths must already be numeric safe integers at least zero; a plain object's length property is ordinary data. [`toMap`](#tomapvalue) copies object entries including symbols or consumes exact two-element array pairs with both own indices. [`toPlainObject`](#toplainobjectvalue) copies a plain object's own enumerable properties into a new plain object, or builds one from the same strict pairs with primitive string/symbol keys. Unsupported inputs throw instead of being boxed or silently converted to empty collections.

[`box`](#boxvalue) preserves nullish input and existing objects; [`unbox`](#unboxvalue) extracts primitive values from wrapper objects without custom coercion. [`toRegExp`](#toregexpvalue-flags) uses native patterns and flags without literal escaping. [`toPromise`](#topromisevalue) adopts values and thenables through native `Promise.resolve`; its resolution failures reject, while some native errors can throw synchronously.

For conditional conversion, use `applyIf` from go-fns 2.0.0 or later. See [conditional conversions](conversions.md#conditional-conversions) for examples.

### Errors and side effects

An ordinary failed check returns `false`. Invalid matcher configuration and unsupported inputs documented by an individual API can throw. Application callbacks, property getters, proxy traps, conversion hooks and iterator operations may also throw; their errors propagate.

Checks are not schema validation or a security boundary. Native identity, local-instance and capability checks have different guarantees. For example, a callable `then` property does not prove correct Promise behaviour. See the [runtime guide](runtime.md) and each function's notes for those boundaries.

Protocol method checks test callability without invoking the method. This includes the browser's callable `document.all` value even though its `typeof` result is `"undefined"`. The separate [`isFunction()`](#isfunctionvalue) predicate deliberately retains its literal `typeof === "function"` contract. A callable class or revoked callable proxy can still throw when invoked; a capability check is not an execution guarantee.

### Empty and blank values

For these checks, **supported collections** are arrays, array-like values, Maps, Sets and plain objects.

[`isEmpty`](#isemptyvalue) and [`isBlank`](#isblankvalue) inspect sized inputs without consuming unsized iterators. They handle strings, native Maps and Sets, and valid array-like lengths before protocol checks. Unsized iterator or iterable capabilities throw `TypeError`; remaining plain dictionaries use own enumerable string keys.

Handle iteration explicitly when consumption is intended.

Blankness is shallow. `[null, undefined]` is blank, but `['']` and `[{}]` are not. Map blankness checks values; Set blankness checks items.

Check the expected type first when a value must be a particular kind of input:

| Requirement              | Check                                     |
| ------------------------ | ----------------------------------------- |
| A non-empty array        | `isArray(value) && !isEmpty(value)`       |
| A non-empty Map          | `isMap(value) && !isEmpty(value)`         |
| A non-empty Set          | `isSet(value) && !isEmpty(value)`         |
| A non-empty plain object | `isPlainObject(value) && !isEmpty(value)` |
| Non-blank text           | `isString(value) && !isBlank(value)`      |

[`isString`](#isstringvalue) accepts primitive strings and boxed `String` objects. Use `typeof value === 'string'` when only primitive strings are acceptable. Negation alone does not establish a type or validate collection items. See [required text and tags](../README.md#check-required-text-and-tags) for element validation.

To remove recognised empty values from mixed settings while retaining `0` and `false`:

<!-- prettier-ignore -->
```javascript
const settings = [null, undefined, false, 0, '', [], 'hello'];

settings.filter(value => !isEmpty(value));   // => [false, 0, 'hello']
```

This filtering keeps other values; it does not restrict the result to strings or collections.

For reusable predicates, the same checks can be composed with go-fns:

<!-- prettier-ignore -->
```javascript
import { isArray, isString, isEmpty, isBlank } from 'go-types';
import { and, not } from 'go-fns';

const hasArrayItems = and(isArray, not(isEmpty));
const hasText = and(isString, not(isBlank));

hasArrayItems(['report.pdf']);               // => true
hasArrayItems(false);                        // => false
hasText('Project notes');                    // => true
hasText('   ');                              // => false
```

### Type specifications

The four collection checks accept a required type-name string or predicate:

- **Type-name string:** One of the native `typeof` names: `'undefined'`, `'object'`, `'boolean'`, `'number'`, `'bigint'`, `'string'`, `'symbol'` or `'function'`. Names are case-sensitive. As with `typeof`, `'object'` includes `null`.
- **Predicate:** A function whose result is evaluated using JavaScript truthiness. It receives one value without a supplied `this` receiver. Bind methods that require a receiver, or use an arrow function.

<!-- prettier-ignore -->
```javascript
class Account {}

isArrayOf([1, 2], 'number');                                     // => true
isArrayOf([1, new Number(2)], 'number');                         // => false
isArrayOf([1, new Number(2)], isNumber);                         // => true
isArrayLikeOf({ 0: 'a', length: 1 }, 'string');                  // => true
isSetOf(new Set([null]), isNull);                                // => true
isMapOf(new Map([['score', 1]]), 'string', isNumber);            // => true
isArrayOf([new Account()], value => value instanceof Account);   // => true
```

Functions are always predicates. A local `instanceof` predicate follows native realm rules; pass [`isDate`](#isdatevalue) to recognise Date objects from other realms. Combine checks with an ordinary predicate, such as `value => isNumber(value) || isNull(value)`, or with the logic utilities in go-fns. [`isNumber`](#isnumbervalue) also accepts Number wrappers; use native `typeof` when only primitive numbers are wanted.

Invalid or missing matchers throw `TypeError` before the collection is inspected, even for empty collections or values of the wrong type. Boxed strings, matcher arrays and descriptor objects are not accepted. Valid empty collections pass without calling predicates. Truthy results match and falsy results do not. Returned promises are truthy and are not awaited; callback exceptions propagate unchanged.

See [Matcher specification contract](#matcher-specification-contract) for traversal and callback rules.

## TypeScript

TypeScript declarations are included; no separate `@types` package is required. They support root and per-function imports. Default imports compiled to CommonJS require `esModuleInterop`.

Named function subpath imports require native ESM with Node16, NodeNext or Bundler resolution. For CommonJS or legacy resolution, use named root imports, direct `require()` calls or default subpath imports.

<!-- prettier-ignore -->
```typescript
const value: unknown = 'hello';

if (typeof value === 'string') {
  value.toUpperCase();         // => 'HELLO'
}
```

Use native `typeof` checks for primitive narrowing. [`isNotNullish`](#isnotnullishvalue) also narrows filtered values. Collection-content checks return `boolean`, even when passed a type guard: sparse arrays and native identity cannot be proved by structural TypeScript types.

[`ensureArray`](#ensurearrayvalue) infers item and array element types and retains readonly tuple shapes. Broad `object` and `unknown` inputs remain conservative. Declarations follow TypeScript array structure and do not promise native identity or custom subtype properties; see [`ensureArray`](#ensurearrayvalue) for the boundaries and callback inference.

[`ensureSet`](#ensuresetvalue) infers Set or array members and preserves `ReadonlySet` restrictions; it wraps other declared inputs as members. Broad inputs remain conservative and custom subtype properties are not promised. See [`ensureSet`](#ensuresetvalue) for native identity and callback inference boundaries.

[`unbox`](#unboxvalue) retains the original object type plus possible primitive payloads because structural properties cannot prove a native wrapper brand. [`box`](#boxvalue) uses `Boxed<T>`; [`toPromise`](#topromisevalue) uses `Promise<Awaited<T>>`.

[`toDate()`](#todatevalue) returns `Date`; it does not promise to preserve extra input properties during conversion. See the [runtime guide](runtime.md#typescript-boundaries) for declaration boundaries.

[`toArray()`](#toarrayvalue), [`toSet()`](#tosetvalue) and [`toMap()`](#tomapvalue) infer definite iterable contents before object or indexed contents. Known symbol properties contribute to inferred values and Map keys. A visibly optional or nullable iterator that may be callable keeps inferred contents conservative because it can override the fallback source; an iterator declared only as `null`/`undefined` permits fallback inference. Structural types cannot prove a plain prototype, enumerability or complete pair indices.

Root and focused CommonJS declarations support strict consumers targeting ES2017 with ES2017 libraries and `skipLibCheck: false`. Runtime support for optional native features remains separate: selecting a newer compiler library does not add BigInt to Node 8. See the [runtime guide](runtime.md#typescript-boundaries) for declaration details.

## Shared contracts

These checks classify values; they do not validate an application schema or provide a security boundary. A successful identity check does not guarantee that replaceable methods or properties are intact. A capability check establishes method presence, not that calling it will succeed.

Application callback, getter, proxy and iterator errors propagate. Native identity checks deliberately catch incompatible-receiver errors when probing a value with a built-in operation; this turns a normal type mismatch into `false`. See [Errors and side effects](#errors-and-side-effects).

TypeScript interfaces describe structure, which does not always prove native identity. Similarly, a failed refinement such as [`isInteger`](#isintegervalue) does not rule out every number, and a failed collection check can still leave a typed sparse array. Declarations therefore return `boolean` where narrowing either branch would be unsafe. See [TypeScript](#typescript) and the [runtime guide](runtime.md#typescript-boundaries).

## Matcher specification contract

Matchers are required for [`isArrayOf(value, matcher)`](#isarrayofvalue-matcher), [`isArrayLikeOf(value, matcher)`](#isarraylikeofvalue-matcher), [`isSetOf(value, matcher)`](#issetofvalue-matcher) and [`isMapOf(value, keyMatcher, valueMatcher)`](#ismapofvalue-keymatcher-valuematcher). Both Map matchers are validated in key/value order before input inspection; validation never probes a callback.

Indexed checks read length once and then use ordinary property reads. Empty slots therefore match `'undefined'` unless an inherited indexed value is present. Matching stops at the first failure. Map checks test each key before its associated value; Map and Set checks use captured native iteration. Iteration is live, so predicates must not mutate those collections.

Predicate results use JavaScript truthiness without coercion hooks, awaiting or thenable inspection. Results are not cached: each reached value is passed to the predicate. Callback closures and instance hooks inside explicit predicates retain their live state. There is no built-in work limit for collection traversal or callback work.

The shared `TypeMatcher` declaration accepts `TypeName | ((this: undefined, value: unknown) => unknown)`. Callback input remains `unknown`, including for typed collections; explicit incompatible receiver requirements are rejected. TypeScript cannot recover a receiver requirement erased from a function type. All four checks return `boolean` and do not narrow either branch.
