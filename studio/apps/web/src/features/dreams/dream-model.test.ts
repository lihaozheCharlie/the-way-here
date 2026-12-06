import { expect, it } from "vitest";
import { dateRange } from "./dream-model";

it("reads a date range written with the English word or the Chinese one", () => {
  const expected = { earliest: "2018-06-01", latest: "2018-08-31" };
  expect(dateRange("2018-06 to 2018-08")).toEqual(expected);
  expect(dateRange("2018-06 至 2018-08")).toEqual(expected);
  expect(dateRange("2018-08 to 2018-06")).toBeUndefined();
  expect(dateRange("2018-06 to 2018-08 extra")).toBeUndefined();
});
