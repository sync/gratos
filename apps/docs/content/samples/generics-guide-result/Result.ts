/** @gqlUnion */
export type Result<T> = T | MyError;

/** @gqlQueryField */
export function myValue(): Result<MyValue> {
  try {
    return getMyValue();
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { message, __typename: "MyError" };
  }
}

/** @gqlQueryField */
export function myOtherValue(): Result<MyOtherValue> {
  try {
    return getMyOtherValue();
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { message, __typename: "MyError" };
  }
}

/** @gqlType */
export type MyValue = {
  __typename: "MyValue";
  /** @gqlField */
  value: string;
};

/** @gqlType */
export type MyOtherValue = {
  __typename: "MyOtherValue";
  /** @gqlField */
  value: string;
};

/** @gqlType */
export type MyError = {
  __typename: "MyError";
  /** @gqlField */
  message: string;
};

function getMyValue(): MyValue {
  return { value: "Hello, World!", __typename: "MyValue" };
}

function getMyOtherValue(): MyOtherValue {
  return { value: "Hello, World!", __typename: "MyOtherValue" };
}
