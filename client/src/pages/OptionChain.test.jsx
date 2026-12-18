import { describe, it, expect } from "vitest";
import React from "react";
import ReactDOMServer from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import OptionChain from "./OptionChain";

describe("OptionChain Component", () => {
    it("renders OptionChain page without throwing", () => {
        const html = ReactDOMServer.renderToString(
            <MemoryRouter initialEntries={["/option-chain/nifty"]}>
                <OptionChain />
            </MemoryRouter>
        );
        expect(html).toContain("Indian");
        expect(html).toContain("Crypto");
        expect(html).toContain("STRIKE");
        expect(html).toContain("CALLS (CE)");
        expect(html).toContain("PUTS (PE)");
    });

    it("renders crypto option chain route without throwing", () => {
        const html = ReactDOMServer.renderToString(
            <MemoryRouter initialEntries={["/option-chain/crypto/btc"]}>
                <OptionChain />
            </MemoryRouter>
        );
        expect(html).toContain("Crypto");
        expect(html).toContain("STRIKE");
    });
});
