import { createRoot } from "react-dom/client";
import "@fontsource-variable/dm-sans";
import "@fontsource/barlow-condensed/latin-800.css";
import "./globals.css";
import Home from "./page";

createRoot(document.getElementById("root")!).render(<Home/>);
