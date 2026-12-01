if (args.test.item?.system.isAttack && args.test.item.system.isMelee)
{
  // For every 1 rolled, add 2 more successes
  let added = (args.test.result.dice.reduce((successes, die) => successes += die.result == 1 ? 2 : 0, 0));
  args.test.result.successes += added;
  if (added > 0)
  {    
    args.test.result.text.push({label: this.effect.name, description: `Added ${added} extra Successes`});
  }
}