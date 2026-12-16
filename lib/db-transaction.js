async function withTransaction(pool, work) {
    if (typeof pool.transaction === 'function') return pool.transaction(work);
    const connection = await pool.promise().getConnection();
    try {
        await connection.beginTransaction();
        const result = await work(connection);
        await connection.commit();
        return result;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

module.exports = { withTransaction };
