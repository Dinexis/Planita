import { describe, expect, it } from "vitest";
import { historyKindText, kindText } from "./locations";

// story 05fb7b20
describe("kind texts", () => {
  it("marks a hidden kind", () => {
    expect(kindText({ kindName: "Empfang", kindActive: true })).toBe("Empfang");
    expect(kindText({ kindName: "Sonstiges", kindActive: false })).toBe(
      "Sonstiges (deaktiviert)",
    );
  });

  it("history: old fixed keys become their label, names stay", () => {
    expect(historyKindText("customer_area")).toBe("Kundenbereich");
    expect(historyKindText("training_center")).toBe("Schulungszentrum");
    expect(historyKindText("Außenlager")).toBe("Außenlager");
  });
});
