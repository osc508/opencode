import { expect, test } from "bun:test"
import { spoken } from "../../src/semantics"

test("leaves Markdown out of what's said", () => {
  expect(spoken("Because **light** attracts *bugs*.")).toBe("Because light attracts bugs.")
  expect(spoken("# Done\n\n- one\n- [two](https://example.com)\n\n> three")).toBe("Done\none\ntwo\nthree")
  expect(spoken("| a | b |\n| --- | --- |\n| 1 | 2 |")).toBe("a b\n1 2")
})

test("keeps the symbols of code and names", () => {
  expect(spoken("Run `ls *.ts` on snake_case_name, 2 * 3 * 4")).toBe("Run ls *.ts on snake_case_name, 2 * 3 * 4")
  expect(spoken("Try:\n\n```ts\nconst a = b ** c ** d\n```\n\nOr **not**.")).toBe(
    "Try:\nconst a = b ** c ** d\nOr not.",
  )
})
