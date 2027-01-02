import type { Knex } from "knex";

export async function up(knex: Knex): Promise<void> {
    await knex.schema.createTable("personal_templates", table => {
        table.string("id", 36).primary();
        table.integer("user_id").notNullable().references("id").inTable("user").onDelete("CASCADE");
        table.string("name", 80).notNullable();
        table.text("compose", "mediumtext").notNullable();
        table.unique([ "user_id", "name" ]);
    });
}

export async function down(knex: Knex): Promise<void> {
    await knex.schema.dropTable("personal_templates");
}
