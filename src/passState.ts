import * as vscode from "vscode";
import type { CompilePass } from "./lib/project";
import type { ProjectIndex } from "./projectIndex";

export class PassState implements vscode.Disposable {
  private pass: CompilePass;
  private readonly emitter = new vscode.EventEmitter<CompilePass>();
  private readonly status: vscode.StatusBarItem;
  private readonly subscriptions: vscode.Disposable[] = [];

  readonly onDidChange = this.emitter.event;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly index: ProjectIndex,
  ) {
    const stored = context.workspaceState.get<string>("s8box.compilePass");
    this.pass = stored === "server" || stored === "client" || stored === "all" ? stored : "all";
    this.status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
    this.status.command = "s8box.setCompilePass";
    this.status.name = "S&box Compile Pass";
    this.subscriptions.push(this.status);
    this.subscriptions.push(index.onDidChange(() => this.render()));
    this.render();
  }

  get current(): CompilePass {
    return this.pass;
  }

  async set(pass: CompilePass): Promise<void> {
    this.pass = pass;
    await this.context.workspaceState.update("s8box.compilePass", pass);
    this.render();
    this.emitter.fire(pass);
  }

  dispose(): void {
    this.emitter.dispose();
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
  }

  private render(): void {
    if (this.index.projects.length === 0) {
      this.status.hide();
      return;
    }
    const label = this.pass === "server" ? "Server" : this.pass === "client" ? "Client" : "All branches";
    this.status.text = `S&box: ${label}`;
    this.status.tooltip = "Symbols used to read #if SERVER and #if CLIENT. Click to change the pass. Run S&box: Update Generated Projects for IntelliSense to push that pass into a generated .csproj.";
    this.status.show();
  }
}
