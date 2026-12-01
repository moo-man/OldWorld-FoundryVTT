import { OldWorldTest } from "../../system/tests/test";

export class OldWorldOpposedMessageModel extends WarhammerMessageModel 
{

        async _onUpdate(data, options, user)
        {
            // If this test is marked as unopposed, get the owner of the defender and remove opposed flag
            if (data.system?.unopposed && this.defenderToken    .actor)
            {
                if (getActiveDocumentOwner(this.defenderToken.actor)?.id == game.user.id)
                {
                    await this.defenderToken.actor?.system.clearOpposed();
                }
            }
        }

    static get actions() {
        return foundry.utils.mergeObject(super.actions, {
            opposedResponse : this._onOpposedResponse,
            applyDamage : this._onApplyDamage
       })
    }

    get defenderToken()
    {
        return game.scenes.get(this.parent.system.defender.scene).tokens.get(this.parent.system.defender.token)
    }

    get attackerToken()
    {
        return this.attackerMessage.system.test.token
    }

    get defenderTest()
    {
        return this.defenderMessage.system.test;
    }

    get attackerTest()
    {
        return this.attackerMessage.system.test;
    }


    static defineSchema() 
    {
        let fields = foundry.data.fields;
        let schema = {};
        schema.attackerMessage = new fields.ForeignDocumentField(foundry.documents.BaseChatMessage)
        schema.defenderMessage = new fields.ForeignDocumentField(foundry.documents.BaseChatMessage)
        schema.defender = new fields.SchemaField({
            token : new fields.StringField(),
            actor : new fields.StringField(),
            alias : new fields.StringField(),
            scene : new fields.StringField()
        });
        schema.unopposed = new fields.BooleanField();
        schema.result = new fields.SchemaField({
            description : new fields.StringField(),
            outcome : new fields.StringField(),
            successes : new fields.NumberField(),
            success : new fields.BooleanField(),
            computed : new fields.BooleanField({initial : false}),
            damage : new fields.SchemaField({
                value : new fields.NumberField({nullable : true, initial: null}),
                ignoreArmour : new fields.BooleanField(),
                excludeStaggeredOptions : new fields.ArrayField(new fields.StringField()),
                applied : new fields.BooleanField(),
                message : new fields.StringField()
            }, {nullable : true})
        })
        return schema;
    }

    /**
     * Creates an opposed test from from 
     * 
     * @param {OldWorldTest} test Attacking Test
     * @param {token} targetToken Token targeted by the test
     * @returns 
     */
    static async createFromTest(test, targetToken)
    {
        let chatData = {
            attacker : test.token,
            defender : targetToken,
            responseOptions : this.getResponseOptions(targetToken.actor, test)
        }
        
        let content = await foundry.applications.handlebars.renderTemplate("systems/whtow/templates/chat/opposed.hbs", chatData);
        return ChatMessage.create({type : "opposed", content, system : {
            attackerMessage : test.message,
            defenderMessage : null,
            defender : {
                token : targetToken.id,
                actor : targetToken.actor?.id,
                alias : targetToken.name,
                scene : targetToken.parent?.id
            },
        }})
    }

    static getResponseOptions(actor, attackerTest)
    {
      if (!actor)
      {
        return [];
      }
      let options = [
        { id : "unopposed", tooltip : game.i18n.localize("TOW.Chat.Unopposed"), icon : "fa-arrow-down" },
        { id : "athletics", tooltip : game.i18n.localize("TOW.SkillName.Athletics"), icon : "fa-reply" },
      ]
  
      if (actor)
      {
        // Use first weapon equipped
        let weapons = actor.itemTypes.weapon.filter(i => i.system.isMelee && i.system.isEquipped);
        let shield = actor.itemTypes.armour.find(i => i.system.shield && i.system.isEquipped);

        if (attackerTest.item?.system.isRanged)
        {
            if (shield)
            {
                options.push({id : shield.id, shield: true, tooltip : `${game.i18n.localize("TOW.SkillName.Defence")} (${shield.name})`, icon : "fa-shield"});
            }
        }
        else 
        {
            for(let weapon of weapons)
            {
                options.push({id : weapon.id, tooltip : `${game.i18n.localize("TOW.SkillName.Defence")} (${weapon.name})`, icon : "fa-shield"});
            }
            if (shield)
            {
                options.push({id : shield.id, shield: true, tooltip : `${game.i18n.localize("TOW.SkillName.Defence")} (${shield.name})`, icon : "fa-shield"});
            }
        }

        let abilities = actor.itemTypes.ability.filter(i => i.system.isAttack && i.system.isMelee);
        for(let ability of abilities)
        {
            options.push({id : ability.id, ability: true, tooltip : `${game.i18n.localize("TOW.SkillName.Defence")} (${ability.name})`, icon : "fa-shield"});
        }


      }
  
      return options;
    }

    async onRender(html)
    {
        // Remove response buttons if not owner of the defendering actor
        if (!this.defenderToken?.actor?.isOwner)
        {
            html.querySelector(".responses")?.remove();
            let applyDamage = html.querySelector("button[data-action='applyDamage']");
            if (applyDamage)
            {
                applyDamage.disabled = true;
                applyDamage.style.opacity = 0.5;
            }
            
        }

        warhammer.utility.replacePopoutTokens(html);
    }

    /**
     * Rerenders the opposed message
     * 
     * @param {Boolean} compute Whether to recompute the opposed result
     */
    async renderResult(compute=false)
    {
        if (compute && this.parent.system.result.computed)
        {
            await this.parent.update({"system.result" : await this.attackerMessage.system.test.computeOpposedResult(this.defenderMessage?.system.test)})
        }
        let chatData = {
            attacker : this.attackerToken,// || this.attackerTest.actor.prototypeToken,
            defender : this.parent.system.defenderMessage?.system.test.token ?? this.defenderToken,
            result : this.parent.system.result
        }

        if (!this.parent.system.result.computed)
        {
            chatData.responseOptions = this.constructor.getResponseOptions(chatData.defender.actor, this.attackerTest);
        }
        
        let content = await foundry.applications.handlebars.renderTemplate("systems/whtow/templates/chat/opposed.hbs", chatData);

        this.parent.update({content})
    }

    /**
     * Set the provided test as the response to this opposed message, compute, and  render
     * 
     * @param {OldWorldTest} test Test registered as a response
     */
    async registerResponse(test)
    {
        let responseData = {
            defenderMessage : test.message, 
            defender: test.context.speaker, 
            result : await this.attackerMessage.system.test.computeOpposedResult(test)
        }
        await this.parent.update({system : responseData})
        this.renderResult();
    }

    /**
     * Designate this opposed test as unopposed, then compute it as such
     */
    async setUnopposed()
    {
        let owner = warhammer.utility.getActiveDocumentOwner(this.parent)
        if (owner.id != game.user.id)
        {
            return owner.query("updateUnopposed", {id : this.parent.id, actor: this.defenderToken.actor.uuid})
        }

        let responseData = {
            result : await this.attackerMessage.system.test.computeOpposedResult(),
            unopposed : true
        }
        await this.parent.update({system : responseData})
        this.renderResult();
    }

    async updateAppliedDamage(message) 
    {
        await this.parent.update({"system.result.damage" : {applied : true, message}})
        this.renderResult();
    }

    static async  _onOpposedResponse(ev, target)
    {
        let type = target.dataset.type;
        let actor = ChatMessage.getSpeakerActor(this.defender);

        switch(type)
        {
            case "unopposed":
                return this.setUnopposed()
            case "athletics":
                return actor.setupSkillTest(type)
            default: 
                if (target.classList.contains("ability"))
                {
                    return actor.setupAbilityTest(type)
                }
                if (target.classList.contains("shield"))
                {
                    return actor.setupSkillTest("defence", {item: type})
                }
                else 
                {
                    return actor.setupWeaponTest(type)
                }

        }
    }

    static async  _onApplyDamage(ev, target)
    {
        let actor = ChatMessage.getSpeakerActor(this.defender);
        actor.system.applyDamage(this.result.damage.value, {opposed : this, item : this.attackerTest.item, test : this.attackerMessage.system.test})
    }
}