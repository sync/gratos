/** @gqlInterface */
interface Person {
  /** @gqlField */
  name: string;
}

/** @gqlType */
export class User implements Person {
  /** @gqlField */
  name: string;

  constructor(name: string) {
    this.name = name;
  }
}
