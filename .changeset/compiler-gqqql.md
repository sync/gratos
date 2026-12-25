---
"gratos": minor
"gratos-server": minor
---

`gratos` no longer needs the `graphql` package. The compiler checks your schema with [gqqql](https://github.com/kitten/gqqql), the engine `gratos-server` runs it on, so a schema that compiles is one the server accepts, once it has a `Query` type. The generated files don't change, and compiling is about 10% faster in our benchmark.

**After you upgrade,** remove `graphql` from your `package.json`, unless your own code or another package (Apollo Client, say) needs it.

**The compiler now also refuses:**

- a type with the name of a built-in one, such as a `@gqlType` named `String` (a `@gqlScalar` named `String` is still fine);
- a directive applied within its own definition, or within the types of its arguments;
- a number too large for a `Float`, such as `1e400`, in any default value or `@gqlAnnotate` tag;
- a `@gqlDirective` on `FRAGMENT_VARIABLE_DEFINITION`, which is not in the GraphQL specification;
- a description or a default value with half of a surrogate pair, such as `"\ud800"`, which GraphQL cannot read.

**Error messages:**

- A wrong value in a `@gqlAnnotate` tag is reported at the tag. It used to point into a "GraphQL request" that was in none of your files.
- Wrong values in `@gqlAnnotate` tags are reported together with most of the schema's other errors, not after you fix those.
- A name that GraphQL does not allow, such as `café` or an enum value `"a b"`, is reported where you wrote it.
- Syntax errors in `@gqlAnnotate` and `@gqlDirective` tags are worded differently, and no message suggests another name ("Did you mean").
