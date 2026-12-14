// @vitest-environment jsdom
// Dependency-contract test (spec 012): every lucide-react icon the app
// imports must still exist and render an <svg>. This is the test that fails
// first when an icon is renamed on a lucide-react major.
import { render } from "@testing-library/react";
import {
  Bold,
  Check,
  ChevronDown,
  ChevronUp,
  Code,
  CodeXml,
  FilePlus,
  FolderOpen,
  Image,
  Italic,
  Link,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Plus,
  Quote,
  Redo2,
  Save,
  Search,
  SquareCode,
  Strikethrough,
  Table,
  Table2,
  Undo2,
  X,
} from "lucide-react";
import { describe, expect, it } from "vitest";

const ICONS = {
  Bold,
  Check,
  ChevronDown,
  ChevronUp,
  Code,
  CodeXml,
  FilePlus,
  FolderOpen,
  Image,
  Italic,
  Link,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Plus,
  Quote,
  Redo2,
  Save,
  Search,
  SquareCode,
  Strikethrough,
  Table,
  Table2,
  Undo2,
  X,
};

describe("lucide-react icons", () => {
  it.each(Object.entries(ICONS))("%s renders an svg", (_name, Icon) => {
    expect(Icon).toBeTruthy();
    const { container } = render(<Icon size={16} strokeWidth={1.75} />);
    expect(container.querySelector("svg")).not.toBeNull();
  });
});
