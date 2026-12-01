let wounds = this.item.getFlag("whtow", "wounds") || 0;

wounds++;

this.script.notification("Wounds Inflicted: " + wounds);

this.item.setFlag("whtow", "wounds", wounds);