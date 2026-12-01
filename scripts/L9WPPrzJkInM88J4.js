let wounds = this.item.getFlag("whtow", "wounds", 0)
this.item.setFlag("whtow", "wounds", 0)

if (!wounds || wounds < 3 )
{
  this.script.message("Less than 3 Wounds inflicted!")
  this.actor.system.rollHazard('willpower', 3, {appendTitle : ` - ${this.effect.name}`})
}