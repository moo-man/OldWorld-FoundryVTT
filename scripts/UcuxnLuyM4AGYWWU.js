if (args.type == "effect" && args.options.action == "create" && ["broken"].some(i => args.document.statuses.has(i)))
{
  this.actor.useItem(this.item);
}