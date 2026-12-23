import { expect, it, vi } from "vitest";
import PricingPage from "./page";
import SubscriptionPage from "../subscription/page";

vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(path); } }));

it.each([PricingPage, SubscriptionPage])("sends old commercial bookmarks to Model Hub", page => {
  expect(() => page()).toThrow("/settings/models");
});
