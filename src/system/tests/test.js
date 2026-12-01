import { OldWorldOpposedMessageModel } from "../../model/message/opposed";

export class OldWorldTest extends WarhammerTestBase 
{
    // Subclasses can define their own template to add onto the main one
    static subTemplate = "";
    static testTemplate = "systems/whtow/templates/chat/tests/test.hbs";


    constructor(data={})
    {
        super();
        this.testData = data.testData;
        this.context = data.context;
        this.result = data.result;
    }

    // Create a new test from dialog data
    static fromData(data)
    {
       return new this(this._separateDialogData(data)); 
    }

    static _separateDialogData(data)
    {
        let testData = {
            target : data.target,
            dice : data.dice += (data.bonus - data.penalty),
            state : data.state,
            rerolls : [], // 2D array
            loseTies: data.loseTies,
            excludeStaggeredOptions: [],
        };
        let context = foundry.utils.mergeObject({
            actor : data.actor.uuid,
            characteristic : data.characteristic,
            rollMode : data.rollMode,
            skill: data.skill,
            endeavour : data.context.endeavour || false,
            action : data.context.action,
            subAction : data.context.subAction,
            speaker : data.speaker,
            itemUuid : data.context.itemUuid,
            messageId : null,
            targetSpeakers : data.targets,
            opposedIds : {}, // map of token IDs to opposed message IDs
            rollClass : "OldWorldTest",
            reload : data.context.reload?.uuid,
            flags: data.context.flags,
            title : data.context.title,
            defending: data.context.defending,
            breakdown : data.context.breakdown
        })

        return {testData, context}
    }


    async roll()
    {
        await this.preRollOperations();
        await this.runPreEffects();
        this.result = {
            rerolls : [],
            loseTies : this.testData.loseTies,
            text: [] // {label, description}
        };

        // If zero or fewer dice, roll 1 die and only succeed on a 1
        if (this.testData.dice <= 0)
        {
            this.testData.dice = 1;
            this.testData.zeroDice = true;
            this.result.text.push({label: "Zero Dice", description: "Only succeeds on a 1"});
        }
        this.result.initialDice = this._sortDice(await this._rollDice(this.testData.dice, this.testData.zeroDice ? 1 : this.testData.target));

        this.result.dice = this.result.initialDice;

        
        if (this.testData.state == "glorious")
        {
            await this.gloriousReroll(false);
        }
        else if (this.testData.state == "grim")
        {
            await this.grimReroll(false);
        }
        await this.computeResult();
        await this.runPostEffects();
        await this.postRollOperations();
    }

    async runPreEffects() {
        return await this.runScripts("preRollTest", {test: this});
      }
    
      async runPostEffects() {
        return await this.runScripts("rollTest", {test: this});
      }

      async runScripts(trigger, args)
      {
        await Promise.all(this.actor.runScripts(trigger, args))
        if (this.item instanceof Item)
        {
          await Promise.all(this.item.runScripts(trigger, args))
        }
      }   


    
    /**
     * 
     * @param {Number} dice Number of dice rolled
     * @param {Number} target Target number for each dice
     * @param {Array} rerolls Indices of any dice that are rerolls, if empty, all dice are active, if contains numbers, only dice with at those indices are being rerolled
     * @returns 
     */
    async _rollDice(dice, target, rerolls=[], {showDSN=false}={})
    {
        let roll = await new Roll(`${dice}d10cs<=${target}`).roll();

        if (showDSN && game.dice3d)
        {
            if (rerolls.length)
            {
                // Not necessarily the cleanest, but since all dice are rolled even for rerolls, remove any that don't matter before showing dice so nice
                let rollJSON = roll.toJSON();
                rollJSON.terms[0].results = rollJSON.terms[0].results.filter((_, index) => rerolls.includes(index));
                await game.dice3d.showForRoll(Roll.fromData(rollJSON), game.user, true);
            }
            else 
            {
                await game.dice3d.showForRoll(roll, game.user, true);
            }
        }
        this._roll = roll;
        let result = roll.dice[0].results.map((d, index) => {
            return {
                success: d.success,
                result: d.result,
                active : rerolls.length ? rerolls.includes(index) : true
            }
        })
        result.forEach(d => d.result = (d.result == 10 ? 0 : d.result)); // Replace 10s with 0s as shown on physical dice

        return result;
    }

    async computeResult()
    {
        let dice = this._getActiveDice();
        this.result.dice = dice;
        if (this.testData.zeroDice)
        {
            this.result.successes = dice.filter(i => i.success).length;
            this.result.failures = dice.filter(i => !i.success).length;
        }
        else 
        {
            this.result.successes = dice.filter(i => i.success).length;
            this.result.failures = dice.filter(i => !i.success).length;
        }
        await this.runScripts("computeSuccesses", {test: this});
        this.result.succeeded = this.result.successes >= 1;
    }


    // Perform any updates based on test result
    async postRollOperations()
    {
        if (this.context.endeavour)
        {
            await this.actor.update({[`system.skills.${this.skill}`] : {improvement : this.actor.system.skills[this.skill].improvement + this.result.failures}});
        }

        if (this.context.reload)
        {
            let weapon = await fromUuid(this.context.reload)
            await weapon.update({"system.reload.current" : weapon.system.reload.current + this.result.successes})
        }
    }

    // Perform any updates before the roll is performed
    async preRollOperations()
    {

    }
    


    async sendToChat({newMessage=false}={})
    {

        let subTemplate 
        if (this.constructor.subTemplate)
        {
            subTemplate = await foundry.applications.handlebars.renderTemplate(this.constructor.subTemplate, this);
        }
        this.subTemplate = subTemplate
        if (this.item)
        {
            this.itemSummary = await this.formatItemSummary()
        }
        else if (this.context.action)
        {
            this.itemSummary = await this.formatActionSummary()       
        }
        let content = await foundry.applications.handlebars.renderTemplate(this.constructor.testTemplate, this);
        
        if (!this.message || newMessage)
        {
            let id = foundry.utils.randomID();
            this.context.messageId = id;
            let chatData = {
                _id : id,
                type : "test",
                system : {...this},
                content,
                rolls: [this._roll],
                speaker : this.context.speaker
            }
            ChatMessage.create(ChatMessage.applyRollMode(chatData, this.context.rollMode), {keepId: true});
        }
        else 
        {
            this.message.update({content, system : {...this}});
        }
    }

    async formatItemSummary()
    {
        return await foundry.applications.handlebars.renderTemplate("systems/whtow/templates/chat/item-summary.hbs", await this.item.system.summaryData());
    }

    async formatActionSummary()
    {
        let actionData = game.oldworld.config.actions[this.context.action]
        let subActionData = actionData.subActions?.[this.context.subAction]

        return await foundry.applications.handlebars.renderTemplate("systems/whtow/templates/chat/action-summary.hbs", {name : actionData.label + (subActionData ? ` - ${subActionData.label}` : ""), description : subActionData?.description || actionData.description });
    }

    /**
     * Checks targets and creates opposed messages for any targets that don't have them
     */
    async handleOpposed()
    {
        let targets = this.targetTokens;

        let opposedIds = foundry.utils.deepClone(this.context.opposedIds);

        // For each target, if no opposed test has been created, create one
        // If already created, rerender the message
        for(let target of targets)
        {
            if (!opposedIds[target.id])
            {
                let message = await OldWorldOpposedMessageModel.createFromTest(this, target)
                opposedIds[target.id] = message.id;
            }
            else 
            {
                let message = game.messages.get(opposedIds[target.id])
                if (message)
                {
                    message.system.renderResult(true);
                }
            }
        }
        this.update({"context.opposedIds" : opposedIds});        
    }

    addTargets(tokens)
    {
        let actors = tokens.filter(t => t.actor).map(t => t.actor);
        this.context.targetSpeakers = this.context.targetSpeakers.concat(tokens.filter(t => t.actor).map(t => t.actor.speakerData(t)));
        actors.forEach(a => {
            a.system.registerOpposed(this.message);
        })
        return this.sendToChat();
    }

    /** 
     * Retrieves the opposed test handler message and sets the provided test as defending
     * 
     * @param {OldWorldTest} test Defending test
     */
    registerOpposedResponse(test)
    {
        game.messages.get(this.context.opposedIds[test.context.speaker.token])?.system.registerResponse(test);
    }


    /**
     * Compute opposed test result with defending test
     * 
     * @param {OldWorldTest} test Test defending against this test, undefined if unopposed
     */
    async computeOpposedResult(test)
    {
        let successes // Opposing test successes

        // Unopposed
        if (!test)
        {
            successes = 0;
        }
        else 
        {
            successes = test.result.successes;
        }
        let opposed = {
            outcome : (this.result.successes >= successes && this.result.successes) ? "success" : "failure",
            successes : this.result.successes - successes,
            success : this.result.loseTies ? this.result.successes > successes : this.result.successes >= successes,
            description : "",
            unopposed : !test,
            text: [],
            computed : true
        }

        // Need to define some things early for scripts to use
        if (this.result.successes == 0 && successes == 0)
        {
            opposed.outcome == "tie";
        }

        if (opposed.success && opposed.computed && this.result.successes > 0)
        {
            opposed.damage = this.computeOpposedDamage(opposed, test)
        }


        let args = {opposed, attackerTest: this, defenderTest: test, attacker: this.actor, defender: this.targets[0]}; // defender is useful if unopposed (no test provided)
        await Promise.all(this.actor.runScripts("computeOpposedAttacker", args));
        await Promise.all(this.item?.runScripts("computeOpposedAttacker", args) || []);

        // Note: These scripts may cause permission issues if a player attacks a GM actor
        await Promise.all(test?.actor?.runScripts("computeOpposedDefender", args) || []);
        await Promise.all(test?.item?.runScripts("computeOpposedDefender", args) || []); 

        // If the result of THIS test is 0 successes, that means both tests had 0, no one wins
        if (opposed.success)
        {
            if (this.result.successes == 0)
            {
                // if unopposed and 0 successes, it's a failure not a tie
                if (opposed.unopposed)
                {
                    opposed.outcome = "failure"
                    opposed.description = "TOW.Chat.Failure"
                    opposed.success = false;

                }
                else 
                {
                    opposed.outcome = "tie"
                    opposed.description = "TOW.Chat.Tie"
                    opposed.success = false;
                }
            }
            else 
            {
                // difference of 0 is considered marginal success
                if (opposed.successes <= 1)
                {
                    opposed.description = "TOW.Chat.MarginalSuccesss"
                }
                else if (opposed.successes == 2)
                {
                    opposed.description = "TOW.Chat.Success"
                }
                else if (opposed.successes >= 3)
                {
                    opposed.description = "TOW.Chat.TotalSuccess"
                }

            }
        }
        else 
        {
            opposed.description = "TOW.Chat.Failure"
            
            if (this.result.loseTies && this.result.successes == successes)
            {
                opposed.text.push("Lose Ties")
            }
        }

        return opposed;
    }

    computeOpposedDamage(result, test)
    {
        
    }

    // Helper for scripts
    successfullyOpposes(successes)
    {
        if (successes == 0)
        {
            return true; // If attacker has no successes, "successfully" opposes
        }
        else 
        {
            return this.result.successes > successes
        }
    }

    update(data)
    {
        return this.message.update({system : data}).then(foundry.utils.mergeObject(this, data));
    }

    /**
     * Rerolls are done by rerolling the entire set of dice, but marking only the ones being rerolled as active
     * Then, to get all dice that should be used in compute, start with original dice roll, then go through each roll
     * and replace each index with the reroll if it should be replaced.
     */
    _getActiveDice()
    {
        let activeDice = foundry.utils.deepClone(this.result.initialDice);
        for(let i = 0; i < activeDice.length; i++)
        {
            activeDice[i].index = i; // Need to store original index because we sort the dice for display
            for(let reroll of this.result.rerolls)
            {
                if (reroll.dice[i]?.active)
                {
                    activeDice[i] = reroll.dice[i];
                    activeDice[i].rerolled = true;
                    activeDice[i].index = i; // Readd index 
                    activeDice[i].added = this.result.initialDice[i].added;
                }
            }
        }
        return activeDice;

    }

    async reroll(label="Reroll", diceIndices=[], compute=true)
    {
        this.result.rerolls.push({label, dice : await this._rollDice(this.testData.dice, this.testData.target, diceIndices, {showDSN: true})});
        if (compute)
        {
            await this.computeResult();
            this.sendToChat();
        }
    }

    async gloriousReroll(compute=true)
    {
        let indices = this.result.dice.map((d, index) => {
            if (!d.success && !d.preventReroll)
            {
                return index
            }
        }).filter(i => !isNaN(i));
        if (indices.length)
        {
            await this.reroll(game.i18n.localize("TOW.Glorious"), indices, compute);
        }
    }

    async grimReroll(compute=true)
    {
        let indices = this.result.dice.map((d, index) => {
            if (d.success && !d.preventReroll)
            {
                return index
            }
        }).filter(i => !isNaN(i));

        if (indices.length)
        {
            await this.reroll(game.i18n.localize("TOW.Grim"), indices, compute);
        }
    }

    async modifyDice(value, compute=true)
    {
        if (value > 0)
        {
            let dice = await this._rollDice(value, this.testData.target, [], {showDSN: true, save: false});
            this.result.initialDice = this.result.initialDice.concat(dice.map(d => {d.added = true; return d}));
            this.testData.dice += value;
        }
        else if (value < 0 && this.result.initialDice.length + value > 0)
        {
            this.result.initialDice = this.result.initialDice.slice(0, this.result.initialDice.length + value)
            this.testData.dice += value;
        }

        if (compute)
        {
            await this.computeResult();
            this.sendToChat();
        }
    }

    _sortDice(dice)
    {
        return dice.toSorted((a, b) => {
            let aResult = a.result == 0 ? 10 : a.result;
            let bResult = b.result == 0 ? 10 : b.result;
            return aResult - bResult;
        });
    }

    get succeeded() {
        return this.result.succeeded;
    }

    get failed() {
        return !this.succeeded;
    }

    get message() {
        return game.messages.get(this.context.messageId);
    }

    get actor()
    {
        return ChatMessage.getSpeakerActor(this.context.speaker);
    }

    get skill() 
    {
        return this.context.skill;
    }

    get token()
    {
        return this.actor.getActiveTokens()[0]?.document || this.actor.prototypeToken
    }

    get targets() 
    {
        return this.context.targetSpeakers.map(i => ChatMessage.getSpeakerActor(i))
    }

    get targetTokens() 
    {
        return this.targets.map(i => i.getActiveTokens()[0]?.document);
    }

    get defendingAgainst()
    {
        return game.messages.get(this.context.defending)?.system.test;
    }

    // If defending, get the opposed message handling the result
    get opposedMessage()
    {
        return game.messages.get(this.defendingAgainst?.context.opposedIds[this.context.speaker.token])
    }

    get item()
    {
        return fromUuidSync(this.context.itemUuid);
    }

    get showChatTest()
    {
        return (this.item?.system.test && !this.item.system.test.self && this.item.system.test.skill) && !this.item.effects.contents.some(e => e.system.transferData.avoidTest.value == "item");
    }
}