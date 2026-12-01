if (args.type == "effect" && args.options.action == "create" && args.document.isCondition)
{
  this.script.notification("Immune to Conditions");
  return false;
}