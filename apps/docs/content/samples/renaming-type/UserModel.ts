/** @gqlType User */
export class UserModel {
  /** @gqlField */
  name: string;

  constructor(name: string) {
    this.name = name;
  }
}
