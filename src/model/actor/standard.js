import OldWorldTables from "../../system/tables";
import { ActionUse } from "../../system/tests/action-use";
import { ItemUse } from "../../system/tests/item-use";
import { OldWorldTest } from "../../system/tests/test";
import { BaseActorModel } from "./base";
import { BlessedDataModel } from "./components/blessed";
import { CharacteristicsModel } from "./components/characteristics";
import { CorruptionDataModel } from "./components/corruption";
import { MagicDataModel } from "./components/magic";
import { MountDataModel } from "./components/mount";
import { NPCCharacteristicsModel } from "./components/npc-characteristics";
import { NPCSkillsModel } from "./components/npc-skills";
import { SkillsModel } from "./components/skills";
let fields = foundry.data.fields;

/**
 * Represents actors that have characteristics and skills
 * Encompasses player characters and NPCs
 */
export class StandardActorModel extends BaseActorModel 
{
    static singletonItemPaths = {
        "blessing" : "blessed",
        "corruption" : "corruption"
    };
    
    static defineSchema() 
    {
        let schema = super.defineSchema();
        schema.characteristics = new fields.EmbeddedDataField(NPCCharacteristicsModel);
        schema.skills = new fields.EmbeddedDataField(NPCSkillsModel);
        schema.speed = new fields.SchemaField({
            value : new fields.StringField({initial : "normal"}),
            modifier : new fields.NumberField({initial : 0, min: 0})
        })
        schema.resilience = new fields.SchemaField({
            value : new fields.NumberField(),
            modifier : new fields.NumberField({initial: 0}),
        }),
        schema.magic = new fields.EmbeddedDataField(MagicDataModel)
        schema.blessed = new fields.EmbeddedDataField(BlessedDataModel)
        schema.corruption = new fields.EmbeddedDataField(CorruptionDataModel)

        schema.mount = new fields.EmbeddedDataField(MountDataModel)
        return schema;
    }

    async _preUpdate(data, options, user)
    {
        await super._preUpdate(data, options, user);

    }

    async _onUpdate(data, options, user)
    {
        await super._onUpdate(data, options, user);
    }
    
    computeBase() 
    {
        this.excludeStaggeredOptions = [];
        super.computeBase();
        this.characteristics.compute();
        this.skills.compute();
        this.resilience.value = 0;
        this.magic.lores = this._handleLores();
    }
    computeDerived()
    {
        super.computeDerived();
        this.resilience.value += this.characteristics.t.value + this.resilience.modifier;   
        this.resilience.armour = 0;
        this.resilience.base = this.resilience.value
        try {
            this.parent.itemTypes.armour.filter(i => i.system.isEquipped).forEach(i => 
            {
                try {
                    let armour = Number(i.system.resilience ? (Roll.safeEval(Roll.replaceFormulaData(i.system.resilience, this.parent)) || 0) : 0)
                    if (armour > 0)
                    {
                        this.resilience.armoured = true;
                        this.resilience.armour += armour;
                    }
                }
                catch(e)
                {
                    console.error("Error evaluating armour " + i.name, i)
                }
            })

            this.resilience.value += this.resilience.armour;
        }
        catch(e)
        {
            console.error(`(${this.parent.name}) Error when computing resilience: ` + e)
        }
    }

        
    _addModelProperties()
    {
        super._addModelProperties();
    }

    async applyDamage(damage, {ignoreArmour, opposed, item, test})
    {
        let resilience = this.resilience.value;
        let text = [];

        if (!item && test?.item)
        {
            item = test.item;
        }

        if (ignoreArmour === undefined && item)
        {
            ignoreArmour = item.system.damage?.ignoreArmour;
        }

        if (test && !(test instanceof OldWorldTest))
        {
            test = game.messages.get(test.context.messageId)?.system?.test;
        }

        const handleDamageReport = (message, {damage, opposed}={}) => {
            if (opposed)
            {
                let owner = warhammer.utility.getActiveDocumentOwner(opposed.parent)
                if (owner.id == game.user.id)
                {
                    opposed.updateAppliedDamage(message)
                }
                else 
                {
                    owner.query("updateAppliedDamage", {id : opposed.parent.id, message})
                }
            }
            else 
            {
                let name = (this.parent.getActiveTokens()[0] ?? this.prototypeToken).name
                ChatMessage.implementation.create({
                    content: message,
                    speaker : {
                        alias: name
                    },
                    flavor : game.i18n.localize("TOW.Chat.AppliedDamage") + ` ${damage ? `(${damage})` : ""}`
                })
            }
        }

        let args = {actor: this.parent, attacker: test?.actor, resilience, ignoreArmour, opposed, test, text, item}
        await Promise.all(this.parent.runScripts("preTakeDamage", args));
        await Promise.all(test?.actor.runScripts("preApplyDamage", args) || []);
        await Promise.all(test?.item?.runScripts("preApplyDamage", args) || []);

        if (args.abort)
        {
            handleDamageReport(typeof args.abort == "string" ? args.abort : "Aborted", {opposed});
            return;
        }

        if (ignoreArmour)
        {
            resilience = this.resilience.base;
        }
        let message = ""

        await this.parent.applyEffect({effects: test?.damageEffects || []});


        // Not ideal but not sure how else to do it
        if (test?.damageEffects.find(e => e.statuses.has("staggered")))
        {
            await Promise.all(this.parent.runScripts("receiveStaggered", {test, opposed, actor : this.parent}) || [])
            await Promise.all(test?.actor.runScripts("inflictStaggered", {test, opposed, actor : this.parent}) || [])
            await Promise.all(test?.item?.runScripts("inflictStaggered", {test, opposed, actor : this.parent}) || [])
        }

        if (test?.damageEffects.find(e => e.statuses.has("prone")))
        {
            await Promise.all(this.parent.runScripts("receiveProne", {test, opposed, actor : this.parent}) || [])
            await Promise.all(test?.actor.runScripts("inflictProne", {test, opposed, actor : this.parent}) || [])
            await Promise.all(test?.item?.runScripts("inflictProne", {test, opposed, actor : this.parent}) || [])
        }

        if (damage > resilience)
        {
            await this.addWound({fromTest: test, opposed});
            message = `TOW.Chat.TakesWound`
            args.result = "wound";
            
        }
        else  if (damage > 0)
        {
            await this.inflictStaggered({fromTest: test, opposed})
            message = `TOW.Chat.GainsStaggered`
            args.result = "staggered";
        }

        await Promise.all(this.parent.runScripts("takeDamage", args));
        await Promise.all(test?.actor.runScripts("applyDamage", args) || []);
        await Promise.all(test?.item?.runScripts("applyDamage", args) || []);

        if (opposed)
        {
            let name = (this.parent.getActiveTokens()[0] ?? this.prototypeToken).name
            handleDamageReport(game.i18n.format(message, {name}), {opposed, damage})
        }
    }

    async addWound({fromTest, opposed, diceModifier=0, roll=true}={})
    {
        let args = {test: fromTest, opposed, diceModifier, actor : this.parent}
        await Promise.all(this.parent.runScripts("receiveWound", args) || [])
        await Promise.all(fromTest?.actor.runScripts("inflictWound", args) || [])
        await Promise.all(fromTest?.item.runScripts("inflictWound", args) || [])

        if (args.abort)
        {
            return;
        }

        if (roll)
        {
            let wounds = this.parent.itemTypes.wound.filter(i => !i.system.treated);
            let formula = `${Math.max(1, wounds.length + 1 + args.diceModifier)}d10`;
            return game.oldworld.tables.rollTable("wounds",  formula, {chatData: {speaker: {alias: this.parent.name}}});
        }
        else 
        {
            this.parent.createEmbeddedDocuments("Item", [{type : "wound", name : "Wound"}])
        }
    }

    async giveGround({flavor="", fromTest, opposed}={})
    {
        ChatMessage.implementation.create({
            content : "<strong>Give Ground!</strong>: Must retreat to an adjacent Zone.",
            speaker : {
                alias : (this.parent.getActiveTokens[0] || this.prototypeToken)?.name
            },
            flavor : flavor || game.i18n.localize("TOW.Dialog.Staggered")
        })

        ActiveEffect.implementation.create({
            name: "Give Ground",
            img: "systems/whtow/assets/icons/give-ground.svg",
            statuses: ["give"],
            system: {
                scriptData: [{
                    label: "Delete",
                    trigger: "endRound",
                    script: "this.effect.delete()"
                }]
            }
        }, {parent: this.parent});

        await Promise.all(this.parent.runScripts("receiveGiveGround", {test: fromTest, opposed, actor : this.parent}) || [])
        await Promise.all(fromTest?.actor.runScripts("inflictGiveGround", {test: fromTest, opposed, actor : this.parent}) || [])
        await Promise.all(fromTest?.item.runScripts("inflictGiveGround", {test: fromTest, opposed, actor : this.parent}) || [])
    }

    async inflictStaggered({fromTest, opposed}={})
    {
        await this.parent.addCondition("staggered", {fromTest, opposed});
    }

    async fallProne({flavor="", fromTest, opposed}={})
    {
        ChatMessage.implementation.create({
            content : "<strong>Falls Prone!</strong>",
            speaker : {
                alias : (this.parent.getActiveTokens[0] || this.prototypeToken)?.name
            },
            flavor : flavor || game.i18n.localize("TOW.Dialog.Staggered")
        })
        await this.parent.addCondition("prone");
        if (this.parent.hasCondition("prone"))
        {
            await Promise.all(this.parent.runScripts("receiveProne", {test: fromTest, opposed, actor : this.parent}) || [])
            await Promise.all(fromTest?.actor.runScripts("inflictProne", {test: fromTest, opposed, actor : this.parent}) || [])
            await Promise.all(fromTest?.item.runScripts("inflictProne", {test: fromTest, opposed, actor : this.parent}) || [])
        }

    }

    async promptStaggeredChoice({excludeOptions=[], user, fromTest, opposed}={})
    {
            let buttons = [
                {
                    action : "wound",
                    label : "Take a Wound",
                },
                {
                    action : "prone",
                    label : "Fall Prone"
                },
                {
                    action : "give",
                    label : "Give Ground"
                }                               // Must always have the option to a least take a wound
            ].filter(i => i.action == "wound" || !excludeOptions.includes(i.action))

            let choice = await foundry.applications.api.Dialog.wait({
                window : {title : `${this.parent.name} - ${game.i18n.localize("TOW.Dialog.Staggered")}`},
                content : `<p>${game.i18n.localize("TOW.Dialog.StaggeredPrompt")}</p>`,
                buttons : buttons
            })

            switch (choice)
            {
                case "give" :
                    await this.giveGround({fromTest, opposed});
                    break;
                case "wound" :
                    await this.addWound({fromTest, opposed});
                    break;
                case "prone" :
                    await this.fallProne({fromTest, opposed})
                    break;
            }

            return choice;
    }

    async doAction(action, subAction)
    {
        let actionData = foundry.utils.deepClone(game.oldworld.config.actions[action]);
        let subActionData = actionData.subActions?.[subAction];

        // Always prioritize subaction, if specified.
        let actionDataToUse = subActionData || actionData;

        if (actionDataToUse)
        {
            // If a script, ignore everything else and execute
            if (actionDataToUse.script)
            {
                actionDataToUse.script(this.parent);
            }
            // If test defined, perform test, add effect to actor if test is succeeded
            else if (!foundry.utils.isEmpty(actionDataToUse.test))
            {
                let skill = actionDataToUse.test.skill;
                if (actionDataToUse.test.chooseSkill)
                {
                    skill = await game.oldworld.utility.skillDialog({title : actionDataToUse.label, defaultValue: skill})
                }
                let test = await this.parent.setupSkillTest(skill, {action, subAction})
                if (actionDataToUse.effect && test.succeeded)
                {
                    this.parent.applyEffect({effectData : actionDataToUse.effect})
                }
            }
            // No test or script defined, just add effect to actor
            else if (actionDataToUse.effect)
            {
                this.parent.applyEffect({effectData : actionDataToUse.effect})
            }

            else if (!subAction && actionData.subActions)
            {
                let subActions = Object.keys(actionData.subActions).map(i => {return {id : i, name : actionData.subActions[i].label}});
                let chosenSubAction = (await ItemDialog.create(subActions, 1, {title : actionData.label, text : "Choose Action"}))[0].id;
                return this.doAction(action, chosenSubAction)
            }
            else {
                ActionUse.fromAction(action, this.parent, {subAction});
            }
        }
    }

    rollMiscast()
    {
        OldWorldTables.rollTable("miscast", `${this.magic.miscasts}d10`)
        this.parent.update({"system.magic.miscasts" : 0})
    }

    async rollHazard(skill, rating=1, context={})
    {
        let test = await this.parent.setupSkillTest(skill, context);
        let diff = test.result.successes - rating;

        if (diff < 0)
        {
            this.addWound({diceModifier : Math.max(1, Math.abs(diff) - 1)})
        }
        return test;
    }


    modifyMiscasts(value, messageData)
    {
        if (value == 0 || this.magic.miscasts == 0)
        {
            return;
        }
        this.parent.update({"system.magic.miscasts" : this.magic.miscasts + value});

        let content = (value > 0 ? "Added " : "Removed ") + Math.abs(value) + " Miscast " + (Math.abs(value) > 1 ? " Dice" : " Die");
        ChatMessage.create(foundry.utils.mergeObject({content, speaker: {alias: this.parent.name}}, messageData))
    }

    async useItem(item, context = {}, options) {
        if (typeof item == "string") {
            if (item.includes(".")) {
                item = await fromUuid(item);
            }
            else {
                item = actor.items.get(item);
            }
        }

        context.item = item;

        if (item.type == "lore")
        {
            return this.parent.setupSkillTest("recall", context, options);
        }

        else if (item.system.test?.self && item.system.test?.skill) {
            this.parent.setupSkillTest(item.system.test.skill, context, options)
        }
        else {
            ItemUse.fromItem(item, this.parent, context);
        }
    }

    async castSpell(spell, potency, fromTest)
    {
        if (fromTest)
        {
            await this.clearCasting()
        }

        let targetSpeakers = fromTest ? fromTest?.context.targetSpeakers : null

        let args = {potency, spell, test: fromTest}
        await this.parent.runScripts("castSpell", args);
        if (targetSpeakers && targetSpeakers.length > 0)
        {
            for(let target of targetSpeakers.map(i => ChatMessage.getSpeakerActor(i)))
            {
                await target?.runScripts("incomingSpell", args);
            }
        }

        if (args.potency <= 0)
        {
            ChatMessage.create({content: `<p><strong>Casting Failed</strong>: Potency reduced to ${args.potency}`, speaker: {alias: this.name}, flavor: spell.name});
            return;
        }

        this.useItem(spell, {potency: args.potency, targets: targetSpeakers})
    }

    clearCasting()
    {
        this.parent.update({"system.magic.casting" : {progress : 0, lore  : ""}});
    }

    _handleLores()
    {
        let spells = this.parent.itemTypes.spell;
        let lores = {
            none : {
                label : "No Lore Specified",
                spells : []
            }
        };
        for(let spell of spells)
        {
            let lore = spell.system.lore
            if (!lore)
            {
                lores.none.spells.push(spell);
            }
            else if (!lores[lore])
            {
                lores[lore] = {
                    spells : [spell],
                    label : game.oldworld.config.magicLore[spell.system.lore],
                    progress: 0
                }
            }
            else 
            {
                lores[lore].spells.push(spell);
            }
        }

        if (this.magic.casting.lore && lores[this.magic.casting.lore])
        {
            lores[this.magic.casting.lore].progress = this.magic.casting.progress;
        }

        return lores;
    }

    get isStandard()
    {
        return true;
    }

    get isArmoured() 
    {
        return this.resilience.armoured;
    }
    get isStaggered() 
    {
        return this.parent.statuses.has("staggered");
    }
    get isProne() 
    {
        return this.parent.statuses.has("prone");
    }
    get isMounted() 
    {
        return this.mount.isMounted;
    }

    get status()
    {
        return this.career?.document?.system.status;
    }
}

