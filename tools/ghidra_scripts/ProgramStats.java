// Headless: prints the memory blocks, the function count and how much of the code block is inside functions.
import ghidra.app.script.GhidraScript;
import ghidra.program.model.listing.*;
import ghidra.program.model.mem.*;

public class ProgramStats extends GhidraScript {
  public void run() throws Exception {
    for (MemoryBlock b : currentProgram.getMemory().getBlocks())
      println("block " + b.getName() + " " + b.getStart() + "-" + b.getEnd() + (b.isInitialized() ? "" : " (uninit)"));
    int n = 0; long bytes = 0;
    for (Function f : currentProgram.getFunctionManager().getFunctions(true)) { n++; bytes += f.getBody().getNumAddresses(); }
    println("functions " + n + ", bytes in functions 0x" + Long.toHexString(bytes));
    println("gp at entry: " + currentProgram.getProgramContext().getValue(currentProgram.getRegister("gp"), toAddr(0x80049B2CL), false));
  }
}
