import { expect, test } from "bun:test";
import { emailLookupForms } from "./email";

test("an email is looked up as typed, then in lowercase", () => {
  expect(emailLookupForms(" Sam@Example.COM ")).toEqual(["Sam@Example.COM", "sam@example.com"]);
  expect(emailLookupForms("sam@example.com")).toEqual(["sam@example.com"]);
  expect(emailLookupForms("")).toEqual([""]);
});
